package workspaces

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

type sizeEntry struct {
	stamp time.Time
	bytes int64
}
type Sizes struct {
	mu      sync.Mutex
	entries map[string]sizeEntry
	slots   chan struct{}
}

func (s *Sizes) Measure(ctx context.Context, path string) (int64, error) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, err
	}
	s.mu.Lock()
	if s.entries == nil {
		s.entries = map[string]sizeEntry{}
		s.slots = make(chan struct{}, 2)
	}
	entry, ok := s.entries[path]
	slots := s.slots
	s.mu.Unlock()
	if ok && entry.stamp.Equal(info.ModTime()) {
		return entry.bytes, nil
	}
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	case <-ctx.Done():
		return 0, ctx.Err()
	}
	out, err := exec.CommandContext(ctx, "du", "-sk", path).Output()
	if err != nil {
		return 0, err
	}
	fields := strings.Fields(string(out))
	if len(fields) == 0 {
		return 0, errors.New("No disk usage returned")
	}
	kb, err := strconv.ParseInt(fields[0], 10, 64)
	if err != nil {
		return 0, err
	}
	s.mu.Lock()
	s.entries[path] = sizeEntry{info.ModTime(), kb * 1024}
	s.mu.Unlock()
	return kb * 1024, nil
}
