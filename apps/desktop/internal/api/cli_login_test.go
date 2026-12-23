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

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestTerminalSignIn(t *testing.T) {
	binary := filepath.Join(t.TempDir(), "local user's cli.exe")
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

func init() {
	kind := os.Getenv("SOVIFF_TEST_CLI_KIND")
	if kind == "" {
		return
	}
	marker := os.Getenv("SOVIFF_TEST_CLI_MARKER")
	args := os.Args[1:]
	if kind == "codex" {
		if slices.Equal(args, []string{"login"}) {
			_ = os.WriteFile(marker, []byte("signed in"), 0600)
			os.Exit(0)
		}
		if slices.Equal(args, []string{"login", "status"}) {
			if _, err := os.Stat(marker); err == nil {
				_, _ = os.Stdout.WriteString("Logged in\n")
				os.Exit(0)
			}
			_, _ = os.Stderr.WriteString("Not logged in\n")
			os.Exit(1)
		}
	}
	if kind == "claude" {
		if slices.Equal(args, []string{"auth", "login"}) {
			_ = os.WriteFile(marker, []byte("signed in"), 0600)
			os.Exit(0)
		}
		if slices.Equal(args, []string{"auth", "status", "--json"}) {
			if _, err := os.Stat(marker); err == nil {
				_, _ = os.Stdout.WriteString("{\"loggedIn\":true}")
				os.Exit(0)
			}
			_, _ = os.Stdout.WriteString("{\"loggedIn\":false}")
			os.Exit(1)
		}
	}
	os.Exit(2)
}

func TestBrowserSignInChecksSavedCLI(t *testing.T) {
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"codex", "claude"} {
		t.Run(kind, func(t *testing.T) {
			dir := t.TempDir()
			path := filepath.Join(dir, "test user's cli.exe")
			testcli.Copy(t, executable, path)
			t.Setenv("SOVIFF_TEST_CLI_KIND", kind)
			t.Setenv("SOVIFF_TEST_CLI_MARKER", filepath.Join(dir, "connected"))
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
