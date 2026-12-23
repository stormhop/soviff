package api

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestAntigravityKeychainGrantWithoutIdentityToken(t *testing.T) {
	for _, grant := range []string{
		`{"access_token":"opaque","refresh_token":"refresh"}`,
		`{"auth_method":"oauth-personal","token":{"access_token":"opaque"}}`,
	} {
		for _, record := range []string{grant, "go-keyring-base64:" + base64.StdEncoding.EncodeToString([]byte(grant)), "go-keyring-encoded:" + hex.EncodeToString([]byte(grant))} {
			credential, err := parseMacOSAntigravityCredential([]byte(record + "\n"))
			if err != nil || string(credential.Contents) != grant || credential.Store != "mac-keychain" {
				t.Fatalf("valid OAuth credential rejected: %v", err)
			}
		}
	}
	for _, invalid := range []string{`{}`, `{"token":{"access_token":" "}}`, "go-keyring-base64:!", "not json"} {
		if _, err := parseMacOSAntigravityCredential([]byte(invalid)); err == nil {
			t.Fatal("accepted unusable credential")
		}
	}
}

func TestAntigravitySystemSignInWithOpaqueGrant(t *testing.T) {
	for _, tc := range []struct {
		name    string
		status  int
		phase   string
		subject string
		old     string
	}{
		{"identified", 200, "signed-in", "test-subject", `{"access_token":"old"}`},
		{"offline", 503, "signed-in", "", `{"access_token":"old"}`},
		{"rejected", 401, "failed", "", `{"access_token":"old"}`},
		{"replace invalid login", 200, "signed-in", "test-subject", `{}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root, home := t.TempDir(), t.TempDir()
			testcli.SetHome(t, home)
			t.Setenv("GEMINI_HOME", filepath.Join(home, ".gemini"))
			t.Setenv("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "true")
			path, err := systemAntigravityCredentialPath()
			if err != nil {
				t.Fatal(err)
			}
			if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(path, []byte(tc.old), 0600); err != nil {
				t.Fatal(err)
			}
			binary := filepath.Join(root, "agy")
			binary = testcli.Script(t, binary, "#!/bin/sh\nprintf '%s' '{\"token\":{\"access_token\":\"new\"}}' > \"$GEMINI_HOME/antigravity-cli/antigravity-oauth-token\"\n")
			h := NewHarness(&Store{Dir: root})
			t.Cleanup(h.Close)
			h.antigravityUserInfoTransport = antigravityRoundTrip(func(r *http.Request) (*http.Response, error) {
				if r.URL.String() != "https://openidconnect.googleapis.com/v1/userinfo" || r.Header.Get("Authorization") != "Bearer new" {
					t.Error("unexpected identity request")
				}
				return &http.Response{StatusCode: tc.status, Body: io.NopCloser(strings.NewReader(`{"sub":"test-subject","email":"test@example.test","email_verified":true}`))}, nil
			})
			if err = h.Configure(AgentRequest{Providers: []Provider{{ID: "antigravity", Kind: "acp", Name: "Antigravity", Binary: binary, Args: []string{"acp"}}}}); err != nil {
				t.Fatal(err)
			}
			a := API{Store: h.store, Harness: h}
			_, err = a.accountsRoute(context.Background(), Request{Provider: "antigravity", Action: "sign-in-active"})
			if err != nil {
				t.Fatal(err)
			}
			h.accountsMu.Lock()
			flow := h.accountSignIns["antigravity"]
			h.accountsMu.Unlock()
			select {
			case <-flow.done:
			case <-time.After(4 * time.Second):
				t.Fatal("sign-in did not finish")
			}
			if flow.Phase != tc.phase {
				t.Fatalf("sign-in phase = %s, error = %s", flow.Phase, flow.Error)
			}
			catalog, err := h.accountCatalog()
			if err != nil {
				t.Fatal(err)
			}
			if tc.phase == "signed-in" {
				if len(catalog.Accounts) != 1 || catalog.Accounts[0].Subject != tc.subject {
					t.Fatal("unexpected saved account")
				}
				if tc.subject != "" && catalog.Accounts[0].Email != "test@example.test" {
					t.Fatal("missing verified email")
				}
			} else if len(catalog.Accounts) != 0 {
				t.Fatal("saved a rejected login")
			}
		})
	}
}
