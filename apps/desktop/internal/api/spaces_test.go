package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestSpacesSettings(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := API{Harness: h, Store: h.store}
	save := func(spaces ...model.Space) error {
		raw, err := json.Marshal(map[string]any{"spaces": spaces})
		if err != nil {
			t.Fatal(err)
		}
		_, err = a.SetSettings(raw)
		return err
	}
	work := model.Space{ID: "work", Name: "Work", Color: "blue", Icon: "briefcase"}
	study := model.Space{ID: "study", Name: "Study", Color: "green", Icon: "study", Provider: "claude", PermissionMode: "ask", Notifications: "attention", Accounts: map[string]string{"GitHub": "cli"}}
	if err := save(study, work); err != nil {
		t.Fatal(err)
	}
	for name, invalid := range map[string][]model.Space{
		"blank name":        {{ID: "a", Name: "  "}},
		"missing id":        {{Name: "A"}},
		"bad permissions":   {{ID: "a", Name: "A", PermissionMode: "root"}},
		"bad notifications": {{ID: "a", Name: "A", Notifications: "sometimes"}},
		"bad account":       {{ID: "a", Name: "A", Accounts: map[string]string{"Linear": "one"}}},
		"Jira without id":   {{ID: "a", Name: "A", Accounts: map[string]string{"Jira": "cli"}}},
		"bad agent access":  {{ID: "a", Name: "A", AgentWrites: map[string]bool{"Linear": true}}},
		"duplicate id":      {work, {ID: "work", Name: "Other"}},
		"duplicate name":    {work, {ID: "other", Name: "work "}},
		"taken look":        {work, {ID: "other", Name: "Other", Color: work.Color, Icon: work.Icon}},
	} {
		if err := save(invalid...); err == nil {
			t.Errorf("Accepted spaces with %s", name)
		}
	}
	settings, err := a.GetSettings()
	if err != nil || len(settings.Spaces) != 2 || !reflect.DeepEqual(settings.Spaces, []model.Space{study, work}) {
		t.Fatal(settings.Spaces, err)
	}
	if err := save(); err != nil {
		t.Fatal(err)
	}
	if settings, err = a.GetSettings(); err != nil || len(settings.Spaces) != 1 || settings.Spaces[0].ID != model.DefaultSpaceID {
		t.Fatal(settings.Spaces, err)
	}
}

func TestSpacesWithOneLookStayEditable(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := API{Harness: h, Store: h.store}
	if err := h.db.SetSetting(appSettingsKey, `{"spacesVersion":3,"spaces":[{"id":"work","name":"Work","color":"blue","icon":"code"},{"id":"study","name":"Study","color":"blue","icon":"code"}]}`); err != nil {
		t.Fatal(err)
	}
	save := func(studyColor, studyName string) error {
		raw, err := json.Marshal(map[string]any{"spaces": []model.Space{
			{ID: "work", Name: "Work", Color: "blue", Icon: "code"},
			{ID: "study", Name: studyName, Color: studyColor, Icon: "code"},
		}})
		if err != nil {
			t.Fatal(err)
		}
		_, err = a.SetSettings(raw)
		return err
	}
	if err := save("blue", "School"); err != nil {
		t.Fatal("a rename must not require a new look:", err)
	}
	if err := save("green", "School"); err != nil {
		t.Fatal(err)
	}
	if err := save("blue", "School"); err == nil {
		t.Fatal("accepted a look that another space has")
	}
}

func TestProjectSpace(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := API{Harness: h, Store: h.store}
	add := func(path, space string) model.Project {
		t.Helper()
		req := Request{SpaceID: space}
		req.Path = path
		result, err := a.workspaceRoute("project/add", req)
		if err != nil {
			t.Fatal(err)
		}
		return result.(model.Project)
	}
	path := repo(t)
	p := add(path, "work")
	if p.SpaceID != "work" {
		t.Fatal(p.SpaceID)
	}
	result, err := a.workspaceRoute("project/update", Request{ID: p.ID, Patch: json.RawMessage(`{"spaceId":"study"}`)})
	if err != nil || result.(model.Project).SpaceID != "study" {
		t.Fatal(result, err)
	}
	for _, step := range []struct{ space, want string }{{"", "study"}, {"home", "home"}} {
		if _, err := a.workspaceRoute("project/remove", Request{ID: p.ID}); err != nil {
			t.Fatal(err)
		}
		if p = add(path, step.space); p.SpaceID != step.want {
			t.Fatalf("Space after adding again with %q = %q, want %q", step.space, p.SpaceID, step.want)
		}
	}
	created, err := a.admission(t.Context(), "project/create", Request{Dir: t.TempDir(), Name: "fresh", Action: "folder", SpaceID: "work"})
	if err != nil || created.(model.Project).SpaceID != "work" {
		t.Fatal(created, err)
	}
	imported, err := a.admission(t.Context(), "project/import", Request{Repos: []string{repo(t)}, SpaceID: "work"})
	if err != nil || imported.([]model.Project)[0].SpaceID != "work" {
		t.Fatal(imported, err)
	}
}

func TestSpaceInbox(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := API{Harness: h, Store: h.store}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v3/search/issues":
			if q := r.URL.Query().Get("q"); q != "is:issue is:open repo:team/api repo:team/web" {
				t.Error(q)
			}
			fmt.Fprint(w, `{"items":[{"number":7,"html_url":"https://example.test/team/web/issues/7"}]}`)
		case "/api/v4/projects/team/api/issues":
			fmt.Fprint(w, `[{"iid":1,"updated_at":"2026-12-01","references":{"full":"team/api#1"}}]`)
		case "/api/v4/projects/team/web/issues":
			fmt.Fprint(w, `[{"iid":2,"updated_at":"2026-12-02","references":{"full":"team/web#2"}}]`)
		default:
			t.Error(r.URL)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	old := integrationHTTPClient
	integrationHTTPClient = server.Client()
	defer func() { integrationHTTPClient = old }()
	host := strings.TrimPrefix(server.URL, "https://")
	ids := map[string]string{}
	for name, remote := range map[string]string{"api": server.URL + "/team/api.git", "web": server.URL + "/team/web.git", "other": "https://elsewhere.test/team/other.git"} {
		path := repo(t)
		if _, err := git(path, "remote", "add", "origin", remote); err != nil {
			t.Fatal(err)
		}
		req := Request{}
		req.Path = path
		added, err := a.workspaceRoute("project/add", req)
		if err != nil {
			t.Fatal(err)
		}
		ids[name] = added.(model.Project).ID
	}
	for provider, want := range map[string][]string{"GitHub": {"web"}, "GitLab": {"web", "api"}} {
		account := tracker.HostedAccount{Provider: provider, ID: "one", Host: host, Token: "example"}
		s := hostedAccounts{Accounts: []tracker.HostedAccount{account}}
		saveSpaces(t, &a, model.Space{ID: "work", Name: "Work", Accounts: map[string]string{provider: "one"}})
		r := Request{Provider: provider, SpaceID: "work", Account: tracker.Account{SiteID: "one"}, Action: "all", ProjectIDs: []string{ids["api"], ids["other"], ids["web"]}}
		result, err := a.inbox(t.Context(), s, "hosted/inbox/issues", r)
		if err != nil {
			t.Fatal(provider, err)
		}
		var got []string
		for _, task := range result.([]github.Task) {
			for name, id := range ids {
				if id == task.ProjectID {
					got = append(got, name)
				}
			}
		}
		if !slices.Equal(got, want) {
			t.Fatalf("%s tasks from %v, want %v", provider, got, want)
		}
		r.ProjectIDs = []string{ids["other"]}
		if result, err = a.inbox(t.Context(), s, "hosted/inbox/issues", r); err != nil || len(result.([]github.Task)) != 0 {
			t.Fatal(provider, result, err)
		}
	}
}

func saveSpaces(t *testing.T, a *API, spaces ...model.Space) {
	t.Helper()
	raw, err := json.Marshal(map[string]any{"spaces": spaces})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.SetSettings(raw); err != nil {
		t.Fatal(err)
	}
}

func TestRemovedSpaceKeepsCommitTemplates(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	home := model.Space{ID: "home", Name: "Home", Color: "blue", Icon: "layers"}
	saveSpaces(t, a, home, model.Space{ID: "work", Name: "Work", Color: "green", Icon: "layers"})
	if _, err := h.db.CommitTemplates("commit-templates/save", "", "", store.CommitTemplate{ID: "t", Scope: "space:work", Label: "Feature", Text: "feat: "}); err != nil {
		t.Fatal(err)
	}
	saveSpaces(t, a, home)
	result, err := h.db.CommitTemplates("commit-templates/list", "project", "home", store.CommitTemplate{})
	if items, _ := result.([]store.CommitTemplate); err != nil || len(items) != 1 || items[0].Scope != "space:home" {
		t.Fatal(result, err)
	}
}

func TestSpaceAgentDefaults(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	if _, err := a.SetSettings(json.RawMessage(`{"provider":"codex","agentPermissionOverrides":{"claude":"full-access"},"disabledAgents":["antigravity"]}`)); err != nil {
		t.Fatal(err)
	}
	saveSpaces(t, a, model.Space{ID: "work", Name: "Work", Provider: "claude", PermissionMode: "ask"}, model.Space{ID: "home", Name: "Home", Provider: "antigravity"})
	for space, want := range map[string][2]string{"work": {"claude", "ask"}, "home": {"codex", "full-access"}, "": {"claude", "ask"}, "deleted": {"codex", "full-access"}} {
		req := Request{SpaceID: space}
		req.Path = repo(t)
		added, err := a.workspaceRoute("project/add", req)
		if err != nil {
			t.Fatal(err)
		}
		p := added.(model.Project)
		rows, err := h.db.Workspaces(p.ID)
		if err != nil {
			t.Fatal(err)
		}
		thread, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: rows[0].ID, Provider: "claude"})
		if err != nil || thread.Settings.Mode != want[1] {
			t.Fatalf("%q: mode %q, want %q: %v", space, thread.Settings.Mode, want[1], err)
		}
		if got := h.currentAppSettings().ForSpace(p.SpaceID).Provider; got != want[0] {
			t.Fatalf("%q: provider %q, want %q", space, got, want[0])
		}
	}
}

func TestSpaceNotifications(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	saveSpaces(t, a, model.Space{ID: "quiet", Name: "Quiet", Notifications: "off"}, model.Space{ID: "work", Name: "Work", Notifications: "attention"})
	for id, space := range map[string]string{"quiet": "quiet", "work": "work", "plain": ""} {
		if err := h.db.AddProject(model.Project{ID: id, Path: "/" + id, DisplayName: id, SpaceID: space}); err != nil {
			t.Fatal(err)
		}
	}
	notices := make(chan store.Activity, 8)
	a.DeliverActivity = func(row store.Activity, _ AppSettings) error { notices <- row; return nil }
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	a.WatchActivity(ctx, func() bool { return false })
	for _, id := range []string{"quiet", "work", "plain"} {
		rows, err := h.db.Workspaces(id)
		if err != nil {
			t.Fatal(err)
		}
		if err = h.db.RecordCheckFailure(rows[0].ID, "run", "Build", "Tests failed"); err != nil {
			t.Fatal(err)
		}
		if _, _, err = h.db.CreateThread(model.Thread{ID: id, WorkspaceID: rows[0].ID, Repo: "/" + id}); err != nil {
			t.Fatal(err)
		}
		if _, err = h.db.RequestApproval(model.Approval{ID: id, ThreadID: id, Kind: "command", Summary: "Test"}); err != nil {
			t.Fatal(err)
		}
	}
	var got []string
	for len(got) < 3 {
		select {
		case row := <-notices:
			got = append(got, row.ThreadID+":"+row.Kind)
		case <-time.After(3 * time.Second):
			t.Fatal("missing notification", got)
		}
	}
	if !slices.Equal(got, []string{"work:approval", ":checks.failed", "plain:approval"}) {
		t.Fatal(got)
	}
}

func TestSpaceAccount(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	accounts := hostedAccounts{
		Accounts: []tracker.HostedAccount{
			{Provider: "GitHub", ID: "personal", Host: "github.com"},
			{Provider: "GitHub", ID: "company", Host: "github.company.test"},
			{Provider: "GitHub", ID: "spare", Host: "github.com"},
		},
	}
	saveSpaces(t, a,
		model.Space{ID: "work", Name: "Work", Accounts: map[string]string{"GitHub": "company"}},
		model.Space{ID: "cli", Name: "CLI", Accounts: map[string]string{"GitHub": "cli"}},
		model.Space{ID: "gone", Name: "Gone", Accounts: map[string]string{"GitHub": "removed"}},
	)
	for space, want := range map[string]string{"work": "company", "cli": "", "gone": "", "": ""} {
		scoped, err := a.accountsForProject(accounts, model.Project{SpaceID: space})
		if err != nil || scoped.current("GitHub").ID != want {
			t.Fatalf("%q: account %q, want %q: %v", space, scoped.current("GitHub").ID, want, err)
		}
		if space == "work" && scoped.remote("github.company.test") != "GitHub" {
			t.Fatal("company host is not recognized")
		}
	}
	for space, connected := range map[string]bool{"work": true, "cli": true, "gone": false, "": false} {
		scoped, err := a.accountsForProject(accounts, model.Project{SpaceID: space})
		if err != nil || scoped.connected("GitHub") != connected || scoped.connected("GitLab") {
			t.Fatal(space, err)
		}
	}
	for _, tc := range []struct {
		space, id string
		allowed   bool
	}{{"work", "company", true}, {"cli", "", true}, {"work", "personal", false}, {"work", "", false}, {"cli", "company", false}, {"gone", "removed", false}, {"gone", "", false}, {"", "personal", false}} {
		_, err := a.accountsForRequest(accounts, "GitHub", Request{SpaceID: tc.space, Account: tracker.Account{SiteID: tc.id}})
		if (err == nil) != tc.allowed {
			t.Fatal(tc, err)
		}
	}
}

func spaceAPI(t *testing.T, accounts map[string]string) *API {
	t.Helper()
	h := NewHarness(&Store{Dir: t.TempDir()})
	t.Cleanup(func() { h.Close() })
	a := &API{Harness: h, Store: h.store}
	saveSpaces(t, a, model.Space{ID: "work", Name: "Work", Accounts: accounts})
	return a
}
