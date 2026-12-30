package tracker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

type HostedAccount struct {
	ID       string
	Provider string
	Host     string
	Login    string
	Token    string
	HTTP     *http.Client `json:"-"`
}

type HostedStatusError struct {
	StatusCode int
	text       string
}

func (e *HostedStatusError) Error() string { return e.text }

func Unauthorized(err error) bool {
	var hosted *HostedStatusError
	var jira *HTTPStatusError
	return errors.As(err, &hosted) && hosted.StatusCode == http.StatusUnauthorized || errors.As(err, &jira) && jira.StatusCode == http.StatusUnauthorized
}

type hostedKey struct{}

func WithHosted(ctx context.Context, account HostedAccount) context.Context {
	return context.WithValue(ctx, hostedKey{}, account)
}
func Hosted(ctx context.Context) HostedAccount {
	a, _ := ctx.Value(hostedKey{}).(HostedAccount)
	return a
}

func HostedHost(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Hostname() == "" || strings.Trim(u.Path, "/") != "" || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("Enter an HTTPS server address without a path")
	}
	return strings.ToLower(u.Host), nil
}

func (a HostedAccount) Request(ctx context.Context, method, path string, fields map[string]any, etag string, include bool) ([]byte, error) {
	base := "https://" + a.Host + "/api/v4/"
	if a.Provider == "GitHub" {
		base = "https://" + a.Host + "/api/v3/"
		if a.Host == "github.com" {
			base = "https://api.github.com/"
		} else if path == "graphql" {
			base = "https://" + a.Host + "/api/"
		}
	} else if path == "graphql" {
		base = "https://" + a.Host + "/api/"
	}
	var body io.Reader
	if fields != nil {
		raw, err := json.Marshal(fields)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, base+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if a.Provider == "GitHub" {
		req.Header.Set("Authorization", "Bearer "+a.Token)
	} else {
		req.Header.Set("PRIVATE-TOKEN", a.Token)
	}
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	res, err := a.do(req, include)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	const limit = 32 << 20
	raw, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if len(raw) > limit {
		return nil, errors.New("Provider response exceeds 32 MiB")
	}
	if path == "graphql" && res.StatusCode != 304 {
		var data struct{ Errors []struct{ Message string } }
		if err = json.Unmarshal(raw, &data); err != nil {
			return nil, err
		}
		if len(data.Errors) > 0 {
			return nil, errors.New(strings.ReplaceAll(data.Errors[0].Message, a.Token, "***"))
		}
	}
	if include {
		header := fmt.Sprintf("HTTP/1.1 %s\r\nETag: %s\r\nContent-Length: %d\r\n\r\n", res.Status, res.Header.Get("ETag"), len(raw))
		raw = append([]byte(header), raw...)
	}
	return raw, nil
}

func hostedErrorDetail(raw []byte) string {
	var body struct{ Message, Error, Errors any }
	if json.Unmarshal(raw, &body) != nil {
		return ""
	}
	var parts []string
	var collect func(name string, value any)
	collect = func(name string, value any) {
		switch v := value.(type) {
		case string:
			if v = strings.TrimSpace(v); v != "" {
				parts = append(parts, strings.TrimSpace(name+" "+v))
			}
		case []any:
			for _, item := range v {
				collect(name, item)
			}
		case map[string]any:
			if text, ok := v["message"].(string); ok && text != "" {
				collect(name, text)
				return
			}
			if field, ok := v["field"].(string); ok {
				code, _ := v["code"].(string)
				collect(field, code)
				return
			}
			for _, key := range slices.Sorted(maps.Keys(v)) {
				collect(key, v[key])
			}
		}
	}
	for _, value := range []any{body.Message, body.Error, body.Errors} {
		collect("", value)
	}
	return strings.Join(parts, "; ")
}

func (a HostedAccount) do(req *http.Request, include bool) (*http.Response, error) {
	client := http.Client{Timeout: 25 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if a.HTTP != nil {
		client.Transport = a.HTTP.Transport
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode == http.StatusTooManyRequests {
		res.Body.Close()
		return nil, errors.New("API rate limit reached")
	}
	if res.StatusCode/100 != 2 && !(include && res.StatusCode == http.StatusNotModified) {
		text := fmt.Sprintf("%s (%s): %s", a.Provider, a.Host, res.Status)
		if res.StatusCode == http.StatusBadRequest || res.StatusCode == http.StatusConflict || res.StatusCode == http.StatusUnprocessableEntity {
			raw, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
			if detail := hostedErrorDetail(raw); detail != "" && a.Token != "" {
				text += ". " + strings.ReplaceAll(detail, a.Token, "***")
			}
		}
		res.Body.Close()
		return nil, &HostedStatusError{StatusCode: res.StatusCode, text: text}
	}
	return res, nil
}

func (a HostedAccount) RequestTail(ctx context.Context, path string, limit int) ([]byte, bool, error) {
	if path == "" || limit < 1 || limit > 1<<20 {
		return nil, false, errors.New("Unsupported hosted operation")
	}
	if a.Provider == "GitHub" {
		return a.redirectedTail(ctx, path, limit)
	}
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://"+a.Host+"/api/v4/"+path, nil)
	if err != nil {
		return nil, false, err
	}
	req.Header.Set("PRIVATE-TOKEN", a.Token)
	res, err := a.do(req, false)
	if err != nil {
		return nil, false, err
	}
	defer res.Body.Close()
	tail := NewLogTail(limit)
	if _, err := io.Copy(tail, res.Body); err != nil {
		return nil, false, err
	}
	return tail.Bytes(), tail.Truncated(), nil
}

func (a HostedAccount) redirectedTail(ctx context.Context, path string, limit int) ([]byte, bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	base := "https://" + a.Host + "/api/v3/"
	if a.Host == "github.com" {
		base = "https://api.github.com/"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+path, nil)
	if err != nil {
		return nil, false, err
	}
	req.Header.Set("Authorization", "Bearer "+a.Token)
	client := http.Client{CheckRedirect: func(next *http.Request, via []*http.Request) error {
		if len(via) > 3 || next.URL.Scheme != "https" {
			return errors.New("Unexpected redirect")
		}
		if next.URL.Host != via[0].URL.Host {
			next.Header.Del("Authorization")
		}
		return nil
	}}
	if a.HTTP != nil {
		client.Transport = a.HTTP.Transport
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, false, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, false, fmt.Errorf("%s (%s): %s", a.Provider, a.Host, res.Status)
	}
	tail := NewLogTail(limit)
	if _, err := io.Copy(tail, res.Body); err != nil {
		return nil, false, err
	}
	return tail.Bytes(), tail.Truncated(), nil
}

func (a HostedAccount) API(ctx context.Context, args ...string) ([]byte, error) {
	if len(args) < 2 || args[0] != "api" {
		return nil, errors.New("Unsupported hosted operation")
	}
	path, method, etag := "", "", ""
	include := false
	var fields map[string]any
	for i := 1; i < len(args); i++ {
		flag := args[i]
		switch flag {
		case "-i":
			include = true
		case "-f", "-F", "-H", "-X":
			i++
			if i >= len(args) {
				return nil, errors.New("Missing API argument")
			}
			value := args[i]
			switch flag {
			case "-H":
				etag = strings.TrimPrefix(value, "If-None-Match: ")
			case "-X":
				method = value
			default:
				k, v, _ := strings.Cut(value, "=")
				if fields == nil {
					fields = map[string]any{}
				}
				fields[k] = v
				if flag == "-F" {
					if n, err := strconv.Atoi(v); err == nil {
						fields[k] = n
					} else if v == "true" || v == "false" {
						fields[k] = v == "true"
					}
				}
			}
		default:
			path = flag
		}
	}
	if path == "graphql" {
		q := fields["query"]
		delete(fields, "query")
		fields = map[string]any{"query": q, "variables": fields}
	}
	if method == "" {
		method = "GET"
		if fields != nil {
			method = "POST"
		}
	}
	return a.Request(ctx, method, path, fields, etag, include)
}
