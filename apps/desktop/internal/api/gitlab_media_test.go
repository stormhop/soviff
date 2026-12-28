package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestGitLabImagesAreBoundToActiveAccountSpaceAndProject(t *testing.T) {
	old, client := tracker.DefaultSecretStore, integrationHTTPClient
	t.Cleanup(func() { tracker.DefaultSecretStore, integrationHTTPClient = old, client })
	tracker.DefaultSecretStore = &memorySecretStore{}
	var hits, jiraHits atomic.Int32
	const avatar = "/uploads/-/system/user/avatar/105/Alex%20Tester.png"
	const attach = "/uploads/648d97c6eef5fc5df8d1004565b3ee5a/screen%20shot.png"
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
	jiraPNG := append(bytes.Clone(png), 'J')
	storage := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Private-Token") != "" {
			t.Error("the token reached the file storage")
		}
		_, _ = w.Write(png)
	}))
	defer storage.Close()
	jira := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		jiraHits.Add(1)
		if r.Header.Get("Private-Token") != "" || r.Header.Get("Authorization") != "Bearer secret" {
			t.Error("wrong credentials for Jira avatar")
		}
		switch {
		case r.URL.Path == "/rest/api/2/user" && r.URL.Query().Get("username") == "kim":
			http.NotFound(w, r)
		case r.URL.Path == "/rest/api/2/user/search" && r.URL.Query().Get("username") == "kim":
			fmt.Fprint(w, `[{"name":"kim2@example.test","active":true},{"name":"kim@example.test","active":true,"avatarUrls":{"48x48":"/secure/useravatar?ownerId=JIRAUSER2&avatarId=8"}}]`)
		case r.URL.Path == "/secure/useravatar" && r.URL.Query().Get("ownerId") == "JIRAUSER2":
			_, _ = w.Write(jiraPNG)
		case r.URL.Path == "/rest/api/2/user" && r.URL.Query().Get("username") == "alex":
			fmt.Fprint(w, `{"avatarUrls":{"48x48":"/secure/useravatar?ownerId=JIRAUSER1&avatarId=7"}}`)
		case r.URL.Path == "/rest/api/2/user":
			fmt.Fprint(w, `{"avatarUrls":{"48x48":"/secure/useravatar?avatarId=1"}}`)
		case r.URL.Path == "/secure/useravatar" && r.URL.Query().Get("ownerId") == "JIRAUSER1":
			_, _ = w.Write(png)
		default:
			t.Errorf("unexpected Jira request %s", r.URL)
		}
	}))
	defer jira.Close()
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.Method != "GET" || r.Header.Get("Private-Token") != "local-fixture" || strings.Contains(r.URL.String(), "local-fixture") {
			t.Error("image request credentials")
		}
		switch r.URL.EscapedPath() {
		case avatar, "/api/v4/projects/org%2Fapp" + attach:
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write(png)
		case "/uploads/-/system/user/avatar/105/private.png":
			http.Error(w, "Sign in", http.StatusUnauthorized)
		case "/uploads/-/system/user/avatar/105/login":
			fmt.Fprint(w, "<html>sign in</html>")
		case "/uploads/-/system/user/avatar/105/redirect":
			http.Redirect(w, r, "/users/sign_in", http.StatusFound)
		case "/uploads/-/system/user/avatar/105/stored":
			http.Redirect(w, r, storage.URL+"/avatar.png?signature=1", http.StatusFound)
		default:
			t.Errorf("wrong target %s", r.URL)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	integrationHTTPClient = server.Client()
	host := strings.TrimPrefix(server.URL, "https://")
	selected := tracker.HostedAccount{Provider: "GitLab", ID: "work", Token: "local-fixture", Host: host}
	data, err := json.Marshal(hostedAccounts{Accounts: []tracker.HostedAccount{selected}})
	if err != nil {
		t.Fatal(err)
	}
	if err := tracker.DefaultSecretStore.Save(context.Background(), hostedService, "Soviff", string(data)); err != nil {
		t.Fatal(err)
	}
	site, _ := json.Marshal(tracker.JiraStore{Sites: []tracker.JiraAccount{{ID: "jira", SiteURL: jira.URL, Token: "secret", AuthType: "server"}}})
	if err := tracker.DefaultSecretStore.Save(context.Background(), jiraService, "Soviff", string(site)); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	app := &API{Harness: h, Store: h.store}
	path := repo(t)
	run(t, path, "remote", "add", "origin", server.URL+"/org/app.git")
	if err := h.DB().AddProject(model.Project{ID: "project", Path: path, SpaceID: "office"}); err != nil {
		t.Fatal(err)
	}
	saveSpaces(t, app, model.Space{ID: "office", Name: "Office", Accounts: map[string]string{"GitLab": "work", "Jira": "jira"}}, model.Space{ID: "home", Name: "Home"}, model.Space{ID: "solo", Name: "Solo", Accounts: map[string]string{"GitLab": "work"}})
	user, jiraSite := "someone", ""
	fetch := func(path, repo, siteID, spaceID, target string) *httptest.ResponseRecorder {
		params := url.Values{"path": {path}, "repo": {repo}, "siteId": {siteID}, "spaceId": {spaceID}, "host": {target}}
		if repo != "" {
			params.Set("projectId", "project")
		} else {
			params.Set("user", user)
			if jiraSite != "" {
				params.Set("jiraSiteId", jiraSite)
			}
		}
		w := httptest.NewRecorder()
		app.ServeHTTP(w, httptest.NewRequest("GET", "/api/gitlab/image?"+params.Encode(), nil))
		return w
	}
	for _, w := range []*httptest.ResponseRecorder{fetch(avatar, "", "work", "office", host), fetch(attach, "org/app", "work", "office", host)} {
		if w.Code != 200 || w.Header().Get("Content-Type") != "image/png" || w.Header().Get("X-Content-Type-Options") != "nosniff" || !bytes.Equal(w.Body.Bytes(), png) {
			t.Fatalf("image %d %q", w.Code, w.Body.String())
		}
	}
	for _, w := range []*httptest.ResponseRecorder{
		fetch(avatar, "", "missing", "office", host), fetch(avatar, "", "work", "home", host), fetch(avatar, "", "work", "office", "elsewhere.example"),
		fetch(attach, "org/other", "work", "office", host), fetch(attach, "org/app", "work", "home", host),
		fetch("/api/v4/user", "", "work", "office", host), fetch("https://elsewhere.test/avatar", "", "work", "office", host),
		fetch("/uploads/-/system/user/avatar/1/%2e%2e", "", "work", "office", host),
		fetch("/uploads/-/system/user/avatar/105/login", "", "work", "office", host),
		fetch("/uploads/-/system/user/avatar/105/redirect", "", "work", "office", host),
	} {
		if w.Code != 404 || strings.Contains(w.Body.String(), "fixture") {
			t.Fatalf("unsafe image response %d", w.Code)
		}
	}
	if w := fetch("/uploads/-/system/user/avatar/105/stored", "", "work", "office", host); w.Code != 200 {
		t.Fatal("avatars in object storage must load", w.Code)
	}
	user = "alex"
	if w := fetch("/uploads/-/system/user/avatar/105/redirect", "", "work", "office", host); w.Code != 200 || !bytes.Equal(w.Body.Bytes(), png) {
		t.Fatal("the Jira photo must replace a private GitLab avatar", w.Code)
	}
	if hits.Load() != 6 {
		t.Fatalf("got %d requests", hits.Load())
	}
	user, jiraSite = "kim", "jira"
	before := jiraHits.Load()
	if w := fetch(avatar, "", "work", "office", host); w.Code != 200 || !bytes.Equal(w.Body.Bytes(), png) || jiraHits.Load() != before {
		t.Fatal("an available GitLab image must take priority")
	}
	private := "/uploads/-/system/user/avatar/105/private.png"
	for _, path := range []string{private, ""} {
		w := fetch(path, "", "work", "office", host)
		if w.Code != 200 || w.Header().Get("Content-Type") != "image/png" || !bytes.Equal(w.Body.Bytes(), jiraPNG) {
			t.Fatalf("missing Jira avatar for %q: %d", path, w.Code)
		}
	}
	before = jiraHits.Load()
	for _, w := range []*httptest.ResponseRecorder{
		fetch("", "", "work", "solo", host), fetch("", "", "work", "home", host),
		fetch("", "", "missing", "office", host), fetch("", "", "work", "office", "elsewhere.example"),
		fetch("", "org/app", "work", "office", host),
		fetch("/api/v4/user", "", "work", "office", host),
		fetch("/uploads/-/system/user/avatar/105/%2e%2e", "", "work", "office", host),
	} {
		if w.Code != 404 {
			t.Fatalf("unexpected access to the Jira avatar: %d", w.Code)
		}
	}
	jiraSite = "previous"
	if w := fetch(private, "", "work", "office", host); w.Code != 404 || jiraHits.Load() != before {
		t.Fatal("a stale or unrelated request must not query Jira")
	}
}
