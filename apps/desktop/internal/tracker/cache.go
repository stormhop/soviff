package tracker

import (
	"bufio"
	"bytes"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

type cachedResponse struct {
	etag string
	data []byte
}
type ReviewCache struct {
	mu      sync.Mutex
	delay   time.Duration
	blocked time.Time
	entries map[string]cachedResponse
}

func (c *ReviewCache) Fetch(key string, request func(string) ([]byte, error)) ([]byte, error) {
	c.mu.Lock()
	entry := c.entries[key]
	blocked := time.Now().Before(c.blocked)
	c.mu.Unlock()
	if blocked {
		return nil, errors.New("API rate limit reached. Waiting before retrying")
	}
	raw, err := request(entry.etag)
	if err != nil {
		msg := strings.ToLower(err.Error())
		if strings.Contains(msg, "rate limit") || strings.Contains(msg, "429") {
			c.mu.Lock()
			c.delay = min(max(time.Minute, c.delay*2), time.Hour)
			c.blocked = time.Now().Add(c.delay)
			c.mu.Unlock()
		}
		return nil, err
	}
	resp, err := http.ReadResponse(bufio.NewReader(bytes.NewReader(raw)), nil)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == 304 {
		return entry.data, nil
	}
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil || len(c.entries) >= 128 {
		c.entries = map[string]cachedResponse{}
	}
	if etag := resp.Header.Get("ETag"); etag != "" {
		c.entries[key] = cachedResponse{etag, data}
	} else {
		delete(c.entries, key)
	}
	if time.Now().After(c.blocked) {
		c.delay = 0
	}
	return data, nil
}
