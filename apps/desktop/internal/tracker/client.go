package tracker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"
)

type Account struct {
	Site     string `json:"site"`
	Email    string `json:"email"`
	Token    string `json:"token"`
	AuthType string `json:"authType,omitempty"`
	SiteID   string `json:"siteId,omitempty"`
}

type SecretStore interface {
	Save(ctx context.Context, service, account, secret string) error
	Load(ctx context.Context, service, account string) (string, error)
	Has(ctx context.Context, service, account string) bool
	Delete(ctx context.Context, service, account string) error
}

type HTTPStatusError struct {
	StatusCode    int
	Endpoint      string
	Body          string
	ScopeMismatch bool
}

func (e *HTTPStatusError) Error() string {
	if e.ScopeMismatch {
		return "Jira rejected the scoped API token because it is missing required permissions (read:jira-work, write:jira-work, read:jira-user)."
	}
	if detail := extractTrackerErrorDetail(e.Body); detail != "" {
		return detail
	}
	switch {
	case e.StatusCode == http.StatusUnauthorized:
		return "Jira rejected the saved sign-in. Update the token in Settings → Spaces."
	case e.StatusCode == http.StatusForbidden:
		return "Jira denied access. Check your permissions or sign in to Jira in a browser."
	case e.StatusCode == http.StatusTooManyRequests:
		return "Jira is limiting requests. Try again in a minute."
	case e.StatusCode >= 500:
		return "Jira is temporarily unavailable. Try again later."
	case e.StatusCode/100 == 3:
		return "Jira redirected the request. Check the VPN and the site URL."
	}
	if e.StatusCode == http.StatusBadRequest {
		return "Jira rejected the request without giving a reason (HTTP 400)."
	}
	if e.StatusCode == http.StatusNotFound {
		return "Jira did not find the requested data (HTTP 404)."
	}
	return fmt.Sprintf("Jira returned HTTP %d", e.StatusCode)
}

func extractTrackerErrorDetail(body string) string {
	if body == "" {
		return ""
	}
	var payload struct {
		ErrorMessages []string        `json:"errorMessages"`
		Errors        json.RawMessage `json:"errors"`
		ErrorMessage  string          `json:"errorMessage"`
		Message       string          `json:"message"`
	}
	if err := json.Unmarshal([]byte(body), &payload); err != nil {
		return ""
	}
	var parts []string
	for _, msg := range payload.ErrorMessages {
		if trimmed := strings.TrimSpace(msg); trimmed != "" {
			parts = append(parts, trimmed)
		}
	}
	var fields map[string]any
	_ = json.Unmarshal(payload.Errors, &fields)
	for _, field := range slices.Sorted(maps.Keys(fields)) {
		if text, ok := fields[field].(string); ok && strings.TrimSpace(text) != "" {
			parts = append(parts, field+": "+strings.TrimSpace(text))
		}
	}
	for _, text := range []string{payload.ErrorMessage, payload.Message} {
		if text = strings.TrimSpace(text); len(parts) == 0 && text != "" {
			parts = append(parts, text)
		}
	}
	return strings.Join(parts, "; ")
}

type InvalidJSONError struct {
	StatusCode int
	Endpoint   string
	Err        error
}

func (e *InvalidJSONError) Error() string {
	return "Jira returned an unexpected page instead of data. Check the VPN and the site URL."
}

func (e *InvalidJSONError) Unwrap() error { return e.Err }

type NetworkError struct {
	Endpoint string
	Err      error
}

func (e *NetworkError) Error() string {
	var network net.Error
	if errors.Is(e.Err, context.DeadlineExceeded) || (errors.As(e.Err, &network) && network.Timeout()) {
		return "Jira did not respond in time. Check the connection or VPN."
	}
	return "Could not reach Jira. Check the connection or VPN."
}

func (e *NetworkError) Unwrap() error { return e.Err }

type Client struct {
	URL, Email, Token string
	HTTP              *http.Client
}

func (c Client) Request(ctx context.Context, method, path string, body, out any) error {
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(data)
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	endpoint := c.URL + path
	req, err := http.NewRequestWithContext(ctx, method, endpoint, reader)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Soviff")
	if c.Email != "" {
		req.SetBasicAuth(c.Email, c.Token)
	} else if c.Token != "" {
		req.Header.Set("Authorization", "Bearer "+c.Token)
	}
	client := c.HTTP
	if client == nil {
		client = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	res, err := client.Do(req)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return err
		}
		return &NetworkError{Endpoint: endpoint, Err: err}
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		rawBody, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
		bodyText := strings.TrimSpace(string(rawBody))
		lower := strings.ToLower(bodyText)
		scopeMismatch := res.StatusCode == http.StatusUnauthorized && (strings.Contains(lower, "scope does not match") || strings.Contains(lower, "missing scope"))
		return &HTTPStatusError{
			StatusCode:    res.StatusCode,
			Endpoint:      endpoint,
			Body:          bodyText,
			ScopeMismatch: scopeMismatch,
		}
	}
	if res.StatusCode == http.StatusNoContent || out == nil {
		return nil
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 16<<20)).Decode(out); err != nil {
		if ctx.Err() != nil {
			return &NetworkError{Endpoint: endpoint, Err: ctx.Err()}
		}
		return &InvalidJSONError{StatusCode: res.StatusCode, Endpoint: endpoint, Err: err}
	}
	return nil
}

type Option struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
