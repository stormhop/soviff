package provider

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type codexResetTestTransport func(*http.Request) (*http.Response, error)

func (transport codexResetTestTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return transport(req)
}

func TestCodexResetCreditsFallbackUsesSelectedProfileAndPreservesKnownZero(t *testing.T) {
	home, profile := t.TempDir(), t.TempDir()
	auth := `{"tokens":{"access_token":"fixture-token","account_id":"fixture-account"}}`
	if err := os.WriteFile(filepath.Join(profile, "auth.json"), []byte(auth), 0600); err != nil {
		t.Fatal(err)
	}
	env := []string{"HOME=" + home, "CODEX_HOME=" + profile}
	gets, posts := 0, 0
	client := *codexResetHTTP
	client.Transport = codexResetTestTransport(func(req *http.Request) (*http.Response, error) {
		if req.Header.Get("Authorization") != "Bearer fixture-token" || req.Header.Get("ChatGPT-Account-Id") != "fixture-account" {
			t.Fatal("request did not use the selected profile")
		}
		var response string
		switch {
		case req.Method == http.MethodGet && req.URL.String() == codexResetCreditsURL:
			gets++
			response = `{"available_count":2,"credits":[
				{"status":"AVAILABLE","expires_at":"2030-01-03T00:00:00Z"},
				{"status":"available","expires_at":"2030-01-02T00:00:00Z"},
				{"status":"redeemed","expires_at":"2030-01-01T00:00:00Z"}]}`
		case req.Method == http.MethodPost && req.URL.String() == codexResetCreditsURL+"/consume":
			posts++
			var body map[string]string
			if err := json.NewDecoder(req.Body).Decode(&body); err != nil || body["redeem_request_id"] != "fixture-attempt" {
				t.Fatal("request did not use the saved attempt key")
			}
			response = `{"code":"already_redeemed"}`
		default:
			t.Fatal("unexpected reset request")
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(response))}, nil
	})
	original := codexResetHTTP
	codexResetHTTP = &client
	t.Cleanup(func() { codexResetHTTP = original })

	credits := ReadCodexResetCredits(t.Context(), env, json.RawMessage(`{"rateLimitResetCredits":{"availableCount":0}}`))
	if credits == nil || credits.AvailableCount != 0 || gets != 0 {
		t.Fatalf("known zero should bypass the fallback, got %+v and %d reads", credits, gets)
	}
	credits = ReadCodexResetCredits(t.Context(), env, json.RawMessage(`{"rateLimitResetCredits":null}`))
	expiry := time.Date(2030, 1, 2, 0, 0, 0, 0, time.UTC).Unix()
	if credits == nil || credits.AvailableCount != 2 || credits.NextExpiresAt != expiry || credits.BackendAccount != "fixture-account" || gets != 1 {
		t.Fatalf("expected fallback count and first available expiry, got %+v and %d reads", credits, gets)
	}
	backend := NewCodexResetBackend(env)
	outcome, err := backend.Consume(t.Context(), "fixture-attempt")
	if err != nil || outcome != "alreadyRedeemed" || posts != 1 {
		t.Fatalf("unexpected consume result %q, error %v and %d attempts", outcome, err, posts)
	}
	if credits := ReadCodexResetCredits(t.Context(), []string{"HOME=" + home}, json.RawMessage(`{}`)); credits != nil || gets != 1 {
		t.Fatalf("a missing profile should preserve unknown availability, got %+v and %d reads", credits, gets)
	}
}
