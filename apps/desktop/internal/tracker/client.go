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
	Site  string `json:"site"`
	Email string `json:"email"`
	Token string `json:"token"`
}

func Keychain(ctx context.Context, provider, op string, account Account) (Account, error) {
	if provider != "Linear" && provider != "Jira" {
		return Account{}, errors.New("Unknown tracker")
	}
	service := "dev.hunklo.app." + strings.ToLower(provider)
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	args := []string{"find-generic-password", "-s", service, "-a", "Hunklo", "-w"}
	switch op {
	case "connect":
		data, err := json.Marshal(account)
		if err != nil {
			return Account{}, err
		}
		args = []string{"add-generic-password", "-U", "-s", service, "-a", "Hunklo", "-w", string(data)}
	case "disconnect":
		args = []string{"delete-generic-password", "-s", service, "-a", "Hunklo"}
	case "get", "status":
		if op == "status" {
			args = args[:len(args)-1]
		}
	default:
		return Account{}, errors.New("Unknown account operation")
	}
	out, err := exec.CommandContext(ctx, "/usr/bin/security", args...).Output()
	if err != nil {
		return Account{}, errors.New("Account is unavailable in Keychain")
	}
	if op == "get" {
		err = json.Unmarshal(out, &account)
	}
	return account, err
}

type Client struct {
	URL, Email, Token string
	HTTP              *http.Client
}

func (c Client) Request(ctx context.Context, method, path string, body, out any) error {
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(data)
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, c.URL+path, reader)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if c.Email != "" {
		req.SetBasicAuth(c.Email, c.Token)
	} else {
		req.Header.Set("Authorization", c.Token)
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
		return fmt.Errorf("Tracker returned HTTP %d", res.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 16<<20)).Decode(out)
}

type Option struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
