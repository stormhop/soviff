package tracker

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHostedGitHubTransport(t *testing.T) {
	for _, raw := range []string{"http://github.com", "https://login@github.com", "https://github.com/api", "https://github.com?login=user"} {
		if _, err := HostedHost(raw); err == nil {
			t.Fatalf("invalid server accepted %q", raw)
		}
	}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-only" {
			t.Error("wrong credentials")
		}
		switch r.URL.Path {
		case "/api/v3/user":
			fmt.Fprint(w, `{"login":"alex"}`)
		case "/api/graphql":
			var body struct {
				Query     string
				Variables map[string]any
			}
			if json.NewDecoder(r.Body).Decode(&body) != nil || body.Variables["n"] != float64(42) || body.Variables["name"] != "repo" || body.Query != "query" {
				t.Error(body)
			}
			if r.Header.Get("If-None-Match") != "" {
				w.WriteHeader(304)
				return
			}
			w.Header().Set("ETag", "v1")
			fmt.Fprint(w, `{"data":{"ok":true}}`)
		case "/api/v3/redirect":
			http.Redirect(w, r, "/unexpected", 302)
		default:
			t.Errorf("unexpected request %s", r.URL)
		}
	}))
	defer srv.Close()
	a := HostedAccount{ID: "test", Token: "test-only", Provider: "GitHub", Host: strings.TrimPrefix(srv.URL, "https://"), HTTP: srv.Client()}
	ctx := context.Background()
	if _, err := a.API(ctx, "api", "user"); err != nil {
		t.Fatal(err)
	}
	if _, err := a.API(ctx, "api", "redirect"); err == nil {
		t.Fatal("followed redirect")
	}
	var cache ReviewCache
	for range 2 {
		raw, err := cache.Fetch("query", func(etag string) ([]byte, error) {
			return a.API(ctx, "api", "graphql", "-i", "-F", "n=42", "-f", "name=repo", "-f", "query=query", "-H", "If-None-Match: "+etag)
		})
		if err != nil || string(raw) != `{"data":{"ok":true}}` {
			t.Fatal(err, string(raw))
		}
	}
}
