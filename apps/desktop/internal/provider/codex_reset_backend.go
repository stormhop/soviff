package provider

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

const codexResetCreditsURL = "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits"

var codexResetHTTP = &http.Client{
	Timeout: 10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

type CodexResetBackend struct {
	token     string
	accountID string
}

func NewCodexResetBackend(env []string) *CodexResetBackend {
	var codexHome, home string
	for _, entry := range env {
		key, value, _ := strings.Cut(entry, "=")
		switch key {
		case "CODEX_HOME":
			codexHome = value
		case "HOME":
			home = value
		}
	}
	if codexHome == "" {
		if home == "" {
			return nil
		}
		codexHome = filepath.Join(home, ".codex")
	}
	var auth struct {
		AuthMode string `json:"auth_mode"`
		Tokens   struct {
			AccessToken string `json:"access_token"`
			AccountID   string `json:"account_id"`
		} `json:"tokens"`
	}
	raw, err := os.ReadFile(filepath.Join(codexHome, "auth.json"))
	if err != nil || json.Unmarshal(raw, &auth) != nil || auth.AuthMode == "apikey" || auth.Tokens.AccessToken == "" {
		return nil
	}
	return &CodexResetBackend{token: auth.Tokens.AccessToken, accountID: auth.Tokens.AccountID}
}

func (b *CodexResetBackend) AccountKey() string {
	if b.accountID != "" {
		return b.accountID
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(b.token)))
}

func (b *CodexResetBackend) request(ctx context.Context, method, url string, fields map[string]string, result any) error {
	var body io.Reader
	if fields != nil {
		raw, err := json.Marshal(fields)
		if err != nil {
			return err
		}
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+b.token)
	req.Header.Set("User-Agent", "codex-cli")
	req.Header.Set("OpenAI-Beta", "codex-1")
	req.Header.Set("originator", "Codex Desktop")
	if b.accountID != "" {
		req.Header.Set("ChatGPT-Account-Id", b.accountID)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := codexResetHTTP.Do(req)
	if err != nil {
		return errors.New("Could not reach Codex to check or use a saved reset")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("Codex reset service returned HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 512*1024)).Decode(result)
}

func (b *CodexResetBackend) Read(ctx context.Context) (*usage.CodexResetCredits, error) {
	var result struct {
		AvailableCount *int `json:"available_count"`
		Credits        []struct {
			Status    string `json:"status"`
			ExpiresAt string `json:"expires_at"`
		} `json:"credits"`
	}
	if err := b.request(ctx, http.MethodGet, codexResetCreditsURL, nil, &result); err != nil {
		return nil, err
	}
	credits := &usage.CodexResetCredits{BackendAccount: b.AccountKey()}
	for _, credit := range result.Credits {
		if !strings.EqualFold(credit.Status, "available") {
			continue
		}
		credits.AvailableCount++
		expiresAt, _ := time.Parse(time.RFC3339, credit.ExpiresAt)
		expiry := expiresAt.Unix()
		if expiry > 0 && (credits.NextExpiresAt == 0 || expiry < credits.NextExpiresAt) {
			credits.NextExpiresAt = expiry
		}
	}
	if result.AvailableCount != nil {
		credits.AvailableCount = max(0, *result.AvailableCount)
	} else if result.Credits == nil {
		return nil, errors.New("Codex did not return the number of available resets")
	}
	return credits, nil
}

func (b *CodexResetBackend) Consume(ctx context.Context, key string) (string, error) {
	var result struct{ Code string }
	if err := b.request(ctx, http.MethodPost, codexResetCreditsURL+"/consume", map[string]string{"redeem_request_id": key}, &result); err != nil {
		return "", err
	}
	switch result.Code {
	case "reset":
		return "reset", nil
	case "already_redeemed":
		return "alreadyRedeemed", nil
	case "nothing_to_reset":
		return "nothingToReset", nil
	case "no_credit":
		return "noCredit", nil
	default:
		return "", errors.New("Codex returned an unknown usage reset result")
	}
}

func ReadCodexResetCredits(ctx context.Context, env []string, raw json.RawMessage) *usage.CodexResetCredits {
	credits := usage.ParseCodexResetCredits(raw)
	if credits != nil && (credits.AvailableCount == 0 || credits.NextExpiresAt > 0) {
		return credits
	}
	backend := NewCodexResetBackend(env)
	if backend == nil {
		return credits
	}
	supplement, err := backend.Read(ctx)
	if err != nil {
		return credits
	}
	if credits != nil && credits.AvailableCount == supplement.AvailableCount {
		credits.NextExpiresAt = supplement.NextExpiresAt
		return credits
	}
	return supplement
}
