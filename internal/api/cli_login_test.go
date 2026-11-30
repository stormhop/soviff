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
