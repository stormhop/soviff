package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestJiraAvatarKeepsTokenOnTheSite(t *testing.T) {
	oldStore, oldClient := tracker.DefaultSecretStore, integrationHTTPClient
	t.Cleanup(func() { tracker.DefaultSecretStore, integrationHTTPClient = oldStore, oldClient })
	tracker.DefaultSecretStore = &memorySecretStore{}
	png := "\x89PNG\r\n\x1a\nrest"
	var asked []string
	integrationHTTPClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		asked = append(asked, r.URL.Host+" "+r.Header.Get("Authorization"))
		reply := func(status int, kind, body string) (*http.Response, error) {
			return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {kind}}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
		}
		switch r.URL.Path {
		case "/secure/useravatar", "/secure/relative":
			return reply(200, "image/png", png)
		case "/secure/moved", "/secure/stolen":
			res, _ := reply(302, "text/html", "")
			res.Header.Set("Location", map[string]string{"/secure/moved": "https://secure.gravatar.com/avatar/1", "/secure/stolen": "https://evil.example/1"}[r.URL.Path])
			return res, nil
		case "/secure/vector":
			return reply(200, "image/svg+xml;charset=UTF-8", "<svg/>")
		case "/secure/login":
			return reply(200, "text/html", "<html>Sign in</html>")
		}
		return reply(200, "image/png", png)
	})}
	account := tracker.JiraAccount{ID: "site", SiteURL: "https://jira.example.test", Token: "secret", AuthType: "server"}
	if err := tracker.SaveJiraStore(t.Context(), tracker.JiraStore{Sites: []tracker.JiraAccount{account}}); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ address, kind, asked string }{
		{"https://jira.example.test/secure/useravatar?avatarId=1", "image/png", "jira.example.test Bearer secret"},
		{"/secure/useravatar?avatarId=2", "image/png", "jira.example.test Bearer secret"},
		{"//jira.example.test/secure/relative", "image/png", "jira.example.test Bearer secret"},
		{"https://jira.example.test/secure/moved", "image/png", "jira.example.test Bearer secret|secure.gravatar.com "},
		{"https://jira.example.test/secure/stolen", "", "jira.example.test Bearer secret"},
		{"https://jira.example.test/secure/vector", "image/svg+xml", "jira.example.test Bearer secret"},
		{"https://jira.example.test/secure/login", "", "jira.example.test Bearer secret"},
		{"https://www.gravatar.com/avatar/2", "image/png", "www.gravatar.com "},
		{"http://jira.example.test/secure/useravatar", "", ""},
		{"https://evil.example/1", "", ""},
		{"https://evilgravatar.com/1", "", ""},
		{"http://127.0.0.1/1", "", ""},
	} {
		asked = nil
		w := httptest.NewRecorder()
		(&API{}).ServeHTTP(w, httptest.NewRequest("GET", "/api/jira/avatar?"+url.Values{"site": {"site"}, "url": {tc.address}}.Encode(), nil))
		if ok := w.Code == 200; ok != (tc.kind != "") || ok && w.Header().Get("Content-Type") != tc.kind {
			t.Errorf("%s: %d %s", tc.address, w.Code, w.Header().Get("Content-Type"))
		}
		if got := strings.Join(asked, "|"); got != tc.asked {
			t.Errorf("%s: asked %q", tc.address, got)
		}
	}
}
