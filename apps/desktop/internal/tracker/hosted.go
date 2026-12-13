package tracker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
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
	client := http.Client{Timeout: 25 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if a.HTTP != nil {
		client.Transport = a.HTTP.Transport
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode == 429 {
		return nil, errors.New("API rate limit reached")
	}
	if res.StatusCode/100 != 2 && !(include && res.StatusCode == 304) {
		return nil, fmt.Errorf("%s (%s): %s", a.Provider, a.Host, res.Status)
	}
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
