package jira

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestJiraAvatarEmailLogin(t *testing.T) {
	const login = "developer.one"
	const exact = `{"name":"Developer.One@company.test","active":true,"avatarUrls":{"48x48":"avatar"}}`
	const similar = `{"name":"developer.one2@company.test","active":true,"avatarUrls":{"48x48":"similar"}}`
	for _, tc := range []struct {
		name     string
		status   int
		results  string
		expected string
	}{
		{"exact username", 200, "", "direct"},
		{"permission denied", 403, "", ""},
		{"rate limited", 429, "", ""},
		{"unavailable", 500, "", ""},
		{"local part", 404, "[" + similar + "," + exact + "]", "avatar"},
		{"smaller image", 404, "[" + strings.Replace(exact, "48x48", "32x32", 1) + "]", "avatar"},
		{"missing domain", 404, "[" + strings.Replace(exact, "company.test", "", 1) + "]", ""},
		{"prefix only", 404, "[" + similar + "]", ""},
		{"no such user", 404, "[]", ""},
		{"inactive", 404, "[" + strings.Replace(exact, "true", "false", 1) + "]", ""},
		{"ambiguous", 404, "[" + exact + "," + strings.Replace(exact, "company.test", "elsewhere.test", 1) + "]", ""},
		{"truncated", 404, "[" + strings.Repeat(similar+",", 19) + exact + "]", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				if r.Method != "GET" || r.URL.Query().Get("username") != login {
					t.Error("wrong user request")
				}
				switch r.URL.Path {
				case "/rest/api/2/user":
					w.WriteHeader(tc.status)
					if tc.status == http.StatusOK {
						fmt.Fprint(w, `{"avatarUrls":{"48x48":"direct"}}`)
					}
				case "/rest/api/2/user/search":
					if tc.results == "" || r.URL.Query().Get("maxResults") != "20" {
						t.Error("unexpected search")
					}
					fmt.Fprint(w, tc.results)
				default:
					t.Error("unexpected request")
				}
			}))
			defer server.Close()
			client := Client{Client: tracker.Client{URL: server.URL}, AuthType: "server"}
			got, err := client.AvatarForLogin(t.Context(), login)
			if got != tc.expected || (got != "") != (err == nil) {
				t.Fatalf("got %q error %v", got, err)
			}
			if calls := calls.Load(); (tc.results != "" && calls != 2) || (tc.results == "" && calls != 1) {
				t.Fatalf("unexpected call count %d", calls)
			}
		})
	}
}

func TestAvatarLookupStaysOnJiraServerAndDoesNotGuessDomains(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/rest/api/2/user" || r.URL.Query().Get("username") != "kim@company.test" {
			t.Error("unexpected profile lookup")
		}
		http.NotFound(w, r)
	}))
	defer server.Close()
	for _, tc := range [][2]string{{"cloud", "kim"}, {"server", ""}, {"server", "*"}, {"server", "kim@company.test"}} {
		client := Client{Client: tracker.Client{URL: server.URL}, AuthType: tc[0]}
		if got, err := client.AvatarForLogin(t.Context(), tc[1]); err == nil || got != "" {
			t.Fatal("unexpected avatar match")
		}
	}
	if calls.Load() != 1 {
		t.Fatal("only the exact server login should be requested")
	}
}
