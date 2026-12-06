package tracker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os/exec"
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

type macOSKeychain struct{}

func (macOSKeychain) Save(ctx context.Context, service, account, secret string) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	_, err := exec.CommandContext(ctx, "/usr/bin/security", "add-generic-password", "-U", "-s", service, "-a", account, "-w", secret).Output()
	if err != nil {
		return errors.New("Account is unavailable in Keychain")
	}
	return nil
}

func (macOSKeychain) Load(ctx context.Context, service, account string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "/usr/bin/security", "find-generic-password", "-s", service, "-a", account, "-w").Output()
	if err != nil {
		return "", errors.New("Account is unavailable in Keychain")
	}
	return strings.TrimRight(string(out), "\r\n"), nil
}

func (macOSKeychain) Has(ctx context.Context, service, account string) bool {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	return exec.CommandContext(ctx, "/usr/bin/security", "find-generic-password", "-s", service, "-a", account).Run() == nil
}

func (macOSKeychain) Delete(ctx context.Context, service, account string) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	err := exec.CommandContext(ctx, "/usr/bin/security", "delete-generic-password", "-s", service, "-a", account).Run()
	if err != nil {
		return errors.New("Account is unavailable in Keychain")
	}
	return nil
}

var DefaultSecretStore SecretStore = macOSKeychain{}

func Keychain(ctx context.Context, provider, op string, account Account) (Account, error) {
	if provider != "Jira" {
		return Account{}, errors.New("Unknown tracker")
	}
	service := "dev.hunklo.app." + strings.ToLower(provider)
	switch op {
	case "connect":
		data, err := json.Marshal(account)
		if err != nil {
			return Account{}, err
		}
		return account, DefaultSecretStore.Save(ctx, service, "Hunklo", string(data))
	case "disconnect":
		return Account{}, DefaultSecretStore.Delete(ctx, service, "Hunklo")
	case "status":
		if !DefaultSecretStore.Has(ctx, service, "Hunklo") {
			return Account{}, errors.New("Account is unavailable in Keychain")
		}
		return Account{}, nil
	case "get":
		store, err := LoadJiraStore(ctx)
		if err != nil {
			return Account{}, err
		}
		active, ok := store.Active()
		if !ok {
			return Account{}, errors.New("Account is unavailable in Keychain")
		}
		return active.ToAccount(), nil
	default:
		return Account{}, errors.New("Unknown account operation")
	}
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
	return fmt.Sprintf("Tracker returned HTTP %d", e.StatusCode)
}

func extractTrackerErrorDetail(body string) string {
	if body == "" {
		return ""
	}
	var payload struct {
		ErrorMessages []string          `json:"errorMessages"`
		Errors        map[string]string `json:"errors"`
		Message       string            `json:"message"`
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
	for field, msg := range payload.Errors {
		if trimmed := strings.TrimSpace(msg); trimmed != "" {
			parts = append(parts, field+": "+trimmed)
		}
	}
	if len(parts) == 0 && strings.TrimSpace(payload.Message) != "" {
		parts = append(parts, strings.TrimSpace(payload.Message))
	}
	return strings.Join(parts, "; ")
}

type InvalidJSONError struct {
	StatusCode int
	Endpoint   string
	Err        error
}

func (e *InvalidJSONError) Error() string {
	return e.Err.Error()
}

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
	req.Header.Set("User-Agent", "Hunklo")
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
		return err
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		rawBody, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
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
		return &InvalidJSONError{StatusCode: res.StatusCode, Endpoint: endpoint, Err: err}
	}
	return nil
}

type Option struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
