package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestHostedGitLabUsersFollowProjectAndSpaceAccount(t *testing.T) {
	old, client := tracker.DefaultSecretStore, integrationHTTPClient
	tracker.DefaultSecretStore = &memorySecretStore{}
	t.Cleanup(func() { tracker.DefaultSecretStore, integrationHTTPClient = old, client })
	var hits atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.Header.Get("Private-Token") != "local-work" || r.URL.Query().Get("search") != "loba" || r.Method != "GET" || r.URL.Path != "/api/v4/projects/org/app/users" && r.URL.Path != "/api/v4/users" {
			t.Error(r.Method, r.URL)
			http.Error(w, "wrong scope", 403)
			return
		}
		fmt.Fprint(w, `[{"username":"lobanov"}]`)
	}))
	defer server.Close()
	integrationHTTPClient = server.Client()
	host := strings.TrimPrefix(server.URL, "https://")
	state := hostedAccounts{Accounts: []tracker.HostedAccount{
		{Provider: "GitLab", ID: "work", Token: "local-work", Host: host},
		{Provider: "GitLab", ID: "personal", Token: "local-personal", Host: host},
	}}
	raw, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err = tracker.DefaultSecretStore.Save(ctx, hostedService, "Soviff", string(raw)); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	path := repo(t)
	run(t, path, "remote", "add", "origin", server.URL+"/org/app.git")
	if err = h.DB().AddProject(model.Project{ID: "app", SpaceID: "office", Path: path}); err != nil {
		t.Fatal(err)
	}
	saveSpaces(t, a, model.Space{ID: "office", Name: "Office", Accounts: map[string]string{"GitLab": "work"}}, model.Space{ID: "home", Name: "Home"})
	fetch := func(provider, account, space, project string, ok bool) {
		t.Helper()
		result, err := a.hostedRoute(ctx, "hosted/inbox/users", Request{Account: tracker.Account{SiteID: account}, Provider: provider, ProjectID: project, SpaceID: space, Search: "@loba"})
		if !ok {
			if err == nil {
				t.Fatal("accepted wrong scope")
			}
			return
		}
		if err != nil {
			t.Fatal(err)
		}
		users := result.(gitlab.UserSearch)
		if users.Host != host || len(users.Users) != 1 || users.Users[0].Username != "lobanov" {
			t.Fatal(users)
		}
	}
	fetch("GitLab", "work", "office", "app", true)
	fetch("GitLab", "work", "office", "", true)
	fetch("GitLab", "work", "home", "app", false)
	fetch("GitLab", "personal", "office", "app", false)
	fetch("GitLab", "work", "", "", false)
	fetch("GitLab", "removed", "office", "", false)
	fetch("GitHub", "work", "office", "", false)
	if hits.Load() != 2 {
		t.Fatal(hits.Load())
	}
}
