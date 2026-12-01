package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestTerminalSignIn(t *testing.T) {
	binary := filepath.Join(t.TempDir(), "local user's cli")
	if err := os.WriteFile(binary, nil, 0700); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		kind string
		args []string
		code int
	}{
		{"codex", []string{"login"}, 200},
		{"claude", []string{"auth", "login"}, 200},
		{"openai", nil, 400},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			called := false
			api := API{SignIn: func(ctx context.Context, path string, args []string) error {
				called = true
				if path != binary || !slices.Equal(args, tc.args) {
					t.Fatalf("unexpected login command %q %q", path, args)
				}
				return nil
			}}
			body, err := json.Marshal(Request{Agent: AgentRequest{Providers: []Provider{{Kind: tc.kind, Binary: binary}}}})
			if err != nil {
				t.Fatal(err)
			}
			r := httptest.NewRequest(http.MethodPost, "/api/agent/sign-in", bytes.NewReader(body))
			r.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			api.ServeHTTP(w, r)
			if w.Code != tc.code || called != (tc.code == 200) {
				t.Fatalf("status %d, called %t", w.Code, called)
			}
		})
	}
}

func TestBrowserSignInChecksSavedCLI(t *testing.T) {
	for _, kind := range []string{"codex", "claude"} {
		t.Run(kind, func(t *testing.T) {
			dir := t.TempDir()
			path := filepath.Join(dir, "test cli")
			script := `#!/bin/sh
case "$*" in
  "login"|"auth login") touch "$0.connected" ;;
  "login status") test -f "$0.connected" && echo "Logged in" ;;
  "auth status --json") test -f "$0.connected" && echo '{"loggedIn":true}' ;;
  *) exit 1 ;;
esac
`
			if err := os.WriteFile(path, []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			h := NewHarness(&Store{Dir: dir})
			defer h.Close()
			if err := h.Configure(AgentRequest{Providers: []Provider{{ID: kind, Name: kind, Kind: kind, Binary: path}}}); err != nil {
				t.Fatal(err)
			}
			got, err := h.BrowserSignIn(context.Background(), kind, "", nil)
			if err != nil || !got.OK || got.Executable != path {
				t.Fatalf("check after login: %+v, %v", got, err)
			}
		})
	}
}
