package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func useSecrets(t *testing.T, values map[string]string) *memorySecretStore {
	t.Helper()
	old, client := tracker.DefaultSecretStore, integrationHTTPClient
	secrets := &memorySecretStore{}
	tracker.DefaultSecretStore = secrets
	t.Cleanup(func() { tracker.DefaultSecretStore, integrationHTTPClient = old, client })
	for service, value := range values {
		if err := secrets.Save(t.Context(), service, "Soviff", value); err != nil {
			t.Fatal(err)
		}
	}
	return secrets
}

const jiraService = "dev.soviff.app.jira"

func TestMigrateAccountsWithoutSpaces(t *testing.T) {
	useSecrets(t, map[string]string{
		hostedService: `{"Accounts":[{"ID":"lab","Provider":"GitLab","Host":"gitlab.test"},{"ID":"spare","Provider":"GitLab","Host":"other.test"}],"Active":{"GitLab":"lab"}}`,
		jiraService:   `{"sites":[{"id":"one"},{"id":"two"}],"activeSiteId":"two"}`,
	})
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	if err := h.db.SetSetting(appSettingsKey, `{"agentJiraWrites":true,"uiLanguage":"ru"}`); err != nil {
		t.Fatal(err)
	}
	if err := h.db.AddProject(model.Project{ID: "app", Path: "/app"}); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := a.MigrateSpaces(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	settings, err := a.GetSettings()
	if err != nil || len(settings.Spaces) != 1 || settings.UILanguage != "ru" {
		t.Fatalf("%+v %v", settings.Spaces, err)
	}
	space := settings.Spaces[0]
	if !reflect.DeepEqual(space.Accounts, map[string]string{"Jira": "two", "GitLab": "lab"}) || !reflect.DeepEqual(space.AgentWrites, map[string]bool{"Jira": true}) {
		t.Fatalf("%+v", space)
	}
	if p, err := h.db.Project("app"); err != nil || p.SpaceID != space.ID {
		t.Fatal(p.SpaceID, err)
	}
}

func TestMigrateAccountsKeepsSpaceChoices(t *testing.T) {
	useSecrets(t, map[string]string{
		hostedService: `{"Accounts":[{"ID":"main","Provider":"GitLab","Host":"a.test"},{"ID":"client","Provider":"GitLab","Host":"b.test"}],"Active":{"GitLab":"main"}}`,
		jiraService:   `{"sites":[{"id":"one"}]}`,
	})
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	if err := h.db.SetSetting(appSettingsKey, `{"spaces":[{"id":"work","name":"Work"},{"id":"client","name":"Client","accounts":{"GitLab":"client"}},{"id":"stale","name":"Stale","accounts":{"GitLab":"removed"}}]}`); err != nil {
		t.Fatal(err)
	}
	for id, space := range map[string]string{"api": "work", "loose": "", "lost": "deleted"} {
		if err := h.db.AddProject(model.Project{ID: id, Path: "/" + id, SpaceID: space}); err != nil {
			t.Fatal(err)
		}
	}
	if err := a.MigrateSpaces(t.Context()); err != nil {
		t.Fatal(err)
	}
	settings, err := a.GetSettings()
	if err != nil || len(settings.Spaces) != 4 {
		t.Fatalf("%+v %v", settings.Spaces, err)
	}
	for id, want := range map[string][2]map[string]string{
		"work":               {{"Jira": "one"}, {"GitLab": "main"}},
		"client":             {{"GitLab": "client"}, {"Jira": "one"}},
		"stale":              {{}, {"GitLab": "main", "Jira": "one"}},
		model.DefaultSpaceID: {{}, {"GitLab": "main", "Jira": "one"}},
	} {
		space := settings.Space(id)
		if !maps.Equal(space.Accounts, want[0]) || !maps.Equal(space.PausedAccounts, want[1]) {
			t.Fatalf("%s: %+v", id, space)
		}
	}
	for id, want := range map[string]string{"api": "work", "loose": model.DefaultSpaceID, "lost": model.DefaultSpaceID} {
		if p, err := h.db.Project(id); err != nil || p.SpaceID != want {
			t.Fatal(id, p.SpaceID, err)
		}
	}
}

func TestMigrationSeparatesSharedAccounts(t *testing.T) {
	useSecrets(t, map[string]string{
		hostedService: `{"Accounts":[{"ID":"lab","Provider":"GitLab","Host":"git.work.test"},{"ID":"hub","Provider":"GitHub","Host":"github.com"}]}`,
		jiraService:   `{"sites":[{"id":"one"}]}`,
	})
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	every := `"accounts":{"Jira":"one","GitLab":"lab","GitHub":"hub"}`
	if err := h.db.SetSetting(appSettingsKey, `{"spacesVersion":2,"spaces":[{"id":"home","name":"Home",`+every+`},{"id":"work","name":"Work",`+every+`},{"id":"study","name":"Study",`+every+`}]}`); err != nil {
		t.Fatal(err)
	}
	for id, remote := range map[string]string{"home": "https://github.com/me/notes.git", "work": "git@git.work.test:team/api.git", "study": ""} {
		dir := t.TempDir()
		if remote != "" {
			for _, args := range [][]string{{"init"}, {"remote", "add", "origin", remote}} {
				if _, err := git(dir, args...); err != nil {
					t.Fatal(err)
				}
			}
		}
		if err := h.db.AddProject(model.Project{ID: id, Path: dir, SpaceID: id}); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := h.db.Workspaces("work")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.db.UpdateWorkspace(rows[0].ID, func(w *model.Workspace) error {
		w.LinkedItems = []model.WorkspaceAttachment{{Provider: "jira", Identifier: "APP-1"}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := a.MigrateSpaces(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	settings, err := a.GetSettings()
	if err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string][2]map[string]string{
		"home":  {{"GitHub": "hub"}, {"Jira": "one", "GitLab": "lab"}},
		"work":  {{"Jira": "one", "GitLab": "lab"}, {"GitHub": "hub"}},
		"study": {{}, {"Jira": "one", "GitLab": "lab", "GitHub": "hub"}},
	} {
		space := settings.Space(id)
		if !maps.Equal(space.Accounts, want[0]) || !maps.Equal(space.PausedAccounts, want[1]) {
			t.Fatalf("%s: %+v", id, space)
		}
	}
}

func TestPausedAccountsStayUntilDisconnected(t *testing.T) {
	useSecrets(t, map[string]string{hostedService: `{"Accounts":[{"ID":"lab","Provider":"GitLab","Host":"a.test"}]}`})
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	account := map[string]string{"GitLab": "lab"}
	saveSpaces(t, a, model.Space{ID: "a", Name: "A", Accounts: account, PausedAccounts: account}, model.Space{ID: "b", Name: "B", PausedAccounts: account})
	settings, _ := a.GetSettings()
	if len(settings.Space("a").PausedAccounts) != 0 {
		t.Fatalf("a connected service must not stay paused: %+v", settings.Space("a"))
	}
	if _, err := agentSpace(settings, model.Project{SpaceID: "b"}, "GitLab", false); err == nil {
		t.Fatal("agents must not use a paused service")
	}
	for _, space := range []string{"a", "b"} {
		result, err := a.integrationsRoute(t.Context(), "integrations/disconnect", Request{SpaceID: space, Provider: "GitLab"})
		if err != nil || result.(map[string]bool)["removed"] != (space == "b") {
			t.Fatal(space, result, err)
		}
	}
}

type lockedSecrets struct{ *memorySecretStore }

func (lockedSecrets) Load(context.Context, string, string) (string, error) {
	return "", errors.New("Keychain is locked")
}

func TestMigrationRetriesWhenKeychainIsLocked(t *testing.T) {
	secrets := useSecrets(t, map[string]string{jiraService: `{"sites":[{"id":"one"}]}`})
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	if err := h.db.SetSetting(appSettingsKey, `{"agentGitLabWrites":true}`); err != nil {
		t.Fatal(err)
	}
	tracker.DefaultSecretStore = lockedSecrets{secrets}
	if err := a.MigrateSpaces(t.Context()); err == nil {
		t.Fatal("a locked Keychain must be reported")
	}
	if _, err := a.SetSettings(json.RawMessage(`{"uiLanguage":"en"}`)); err != nil {
		t.Fatal(err)
	}
	tracker.DefaultSecretStore = secrets
	if err := a.MigrateSpaces(t.Context()); err != nil {
		t.Fatal(err)
	}
	settings, _ := a.GetSettings()
	if space := settings.Spaces[0]; space.Accounts["Jira"] != "one" || !space.AgentWrites["GitLab"] {
		t.Fatalf("%+v", space)
	}
}

func TestDisconnectSpaceKeepsSharedAccounts(t *testing.T) {
	useSecrets(t, map[string]string{
		hostedService: `{"Accounts":[{"ID":"shared","Provider":"GitLab","Host":"a.test"}]}`,
		jiraService:   `{"sites":[{"id":"one"}]}`,
	})
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	accounts := map[string]string{"GitLab": "shared"}
	saveSpaces(t, a, model.Space{ID: "a", Name: "A", Accounts: accounts, AgentWrites: map[string]bool{"GitLab": true}}, model.Space{ID: "b", Name: "B", Accounts: map[string]string{"GitLab": "shared", "Jira": "one"}})
	disconnect := func(space, service string, removed bool) {
		t.Helper()
		result, err := a.integrationsRoute(t.Context(), "integrations/disconnect", Request{SpaceID: space, Provider: service})
		if err != nil || result.(map[string]bool)["removed"] != removed {
			t.Fatal(space, service, result, err)
		}
	}
	disconnect("a", "GitLab", false)
	settings, _ := a.GetSettings()
	if len(settings.Space("a").Accounts)+len(settings.Space("a").AgentWrites) != 0 || settings.Space("b").Accounts["GitLab"] != "shared" {
		t.Fatalf("%+v", settings.Spaces)
	}
	disconnect("b", "GitLab", true)
	disconnect("b", "Jira", true)
	if saved, err := loadHosted(t.Context()); err != nil || len(saved.Accounts) != 0 || tracker.HasJiraStore(t.Context()) {
		t.Fatal(saved, err)
	}
	if _, err := a.integrationsRoute(t.Context(), "integrations/disconnect", Request{SpaceID: "a", Provider: "GitLab"}); errorCode(err) != "not_connected" {
		t.Fatal(err)
	}
}

func TestSpaceChangesClearCachedReviews(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	saveSpaces(t, a, model.Space{ID: "a", Name: "A", Accounts: map[string]string{"GitLab": "one"}}, model.Space{ID: "b", Name: "B", Accounts: map[string]string{"GitLab": "one"}})
	for _, id := range []string{"a", "b"} {
		if err := h.db.AddProject(model.Project{ID: id, Path: "/" + id, SpaceID: id}); err != nil {
			t.Fatal(err)
		}
		rows, err := h.db.Workspaces(id)
		if err != nil {
			t.Fatal(err)
		}
		if err := h.db.SetWorkspaceReview(rows[0], &model.HostedReview{Provider: "GitLab", Number: 1}, ""); err != nil {
			t.Fatal(err)
		}
	}
	reviewed := func(id string) bool {
		rows, err := h.db.Workspaces(id)
		if err != nil {
			t.Fatal(err)
		}
		return rows[0].Review != nil
	}
	saveSpaces(t, a, model.Space{ID: "a", Name: "A", Accounts: map[string]string{"GitLab": "two"}}, model.Space{ID: "b", Name: "Renamed", Accounts: map[string]string{"GitLab": "one"}})
	if reviewed("a") || !reviewed("b") {
		t.Fatal("only the space with a new account loses its reviews")
	}
	if _, err := a.workspaceRoute("project/update", Request{ID: "b", Patch: json.RawMessage(`{"spaceId":"a"}`)}); err != nil {
		t.Fatal(err)
	}
	if reviewed("b") {
		t.Fatal("a moved project keeps the review of the old account")
	}
	saveSpaces(t, a, model.Space{ID: "b", Name: "B"})
	if p, err := h.db.Project("a"); err != nil || p.SpaceID != "b" {
		t.Fatal(p.SpaceID, err)
	}
}

func TestAgentsUseJiraOfTheirSpace(t *testing.T) {
	servers := map[string]*httptest.Server{}
	sites := []tracker.JiraAccount{}
	useSecrets(t, nil)
	posts := 0
	for _, id := range []string{"one", "two"} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == "POST" {
				posts++
			}
			if r.Header.Get("Authorization") != "Bearer token-"+id {
				t.Error("wrong account on", id)
			}
			fmt.Fprintf(w, `{"id":"1","key":"APP-1","fields":{"summary":"Issue from %s"}}`, id)
		}))
		defer server.Close()
		servers[id] = server
		sites = append(sites, tracker.JiraAccount{ID: id, SiteURL: server.URL, Token: "token-" + id, AuthType: "server"})
	}
	if err := tracker.SaveJiraStore(t.Context(), tracker.JiraStore{Sites: sites}); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	saveSpaces(t, a,
		model.Space{ID: "one", Name: "One", Accounts: map[string]string{"Jira": "one"}, AgentWrites: map[string]bool{"Jira": true}},
		model.Space{ID: "two", Name: "Two", Accounts: map[string]string{"Jira": "two"}},
		model.Space{ID: "none", Name: "None"})
	code := func(err error) string {
		var failure *orchestration.Failure
		if errors.As(err, &failure) {
			return failure.Code
		}
		return ""
	}
	callers := map[string]string{}
	for _, id := range []string{"one", "two", "none"} {
		if err := h.db.AddProject(model.Project{ID: id, Path: "/" + id, SpaceID: id}); err != nil {
			t.Fatal(err)
		}
		rows, err := h.db.Workspaces(id)
		if err != nil {
			t.Fatal(err)
		}
		if _, _, err := h.db.CreateThread(model.Thread{ID: id, WorkspaceID: rows[0].ID, Repo: "/" + id}); err != nil {
			t.Fatal(err)
		}
		callers[id] = id
	}
	for _, id := range []string{"one", "two"} {
		result, err := h.cliJira(t.Context(), callers[id], "show", orchestration.Flags{"key": "APP-1"})
		raw, _ := json.Marshal(result)
		if err != nil || !strings.Contains(string(raw), "Issue from "+id) {
			t.Fatal(id, string(raw), err)
		}
	}
	if _, err := h.cliJira(t.Context(), callers["none"], "show", orchestration.Flags{"key": "APP-1"}); code(err) != "not_connected" {
		t.Fatal(err)
	}
	if _, err := h.cliJira(t.Context(), callers["two"], "comment", orchestration.Flags{"key": "APP-1", "body": "x"}); code(err) != "disabled" || posts != 0 {
		t.Fatal(err, posts)
	}
	if _, err := h.cliJira(t.Context(), callers["one"], "comment", orchestration.Flags{"key": "APP-1", "body": "x"}); err != nil || posts != 1 {
		t.Fatal(err, posts)
	}
}

func TestInboxNeverUsesAnotherSpaceAccount(t *testing.T) {
	useSecrets(t, nil)
	hits := map[string]int{}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits[r.Header.Get("Private-Token")]++
		fmt.Fprint(w, `[]`)
	}))
	defer server.Close()
	integrationHTTPClient = server.Client()
	host := strings.TrimPrefix(server.URL, "https://")
	raw, _ := json.Marshal(hostedAccounts{Accounts: []tracker.HostedAccount{{ID: "a", Provider: "GitLab", Host: host, Token: "token-a"}, {ID: "b", Provider: "GitLab", Host: host, Token: "token-b"}}})
	if err := tracker.DefaultSecretStore.Save(t.Context(), hostedService, "Soviff", string(raw)); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	saveSpaces(t, a, model.Space{ID: "a", Name: "A", Accounts: map[string]string{"GitLab": "a"}}, model.Space{ID: "b", Name: "B", Accounts: map[string]string{"GitLab": "b"}}, model.Space{ID: "none", Name: "None"})
	inbox := func(space, account string) error {
		rows, err := a.hostedRoute(t.Context(), "hosted/inbox", Request{Provider: "GitLab", SpaceID: space, Action: "all", Account: tracker.Account{SiteID: account}})
		if err == nil && len(rows.([]github.Task)) != 0 {
			t.Fatal(rows)
		}
		return err
	}
	if err := errors.Join(inbox("a", "a"), inbox("b", "b")); err != nil {
		t.Fatal(err)
	}
	if err := inbox("none", ""); errorCode(err) != "not_connected" {
		t.Fatal(err)
	}
	if inbox("a", "b") == nil || inbox("", "a") == nil {
		t.Fatal("accepted an account of another space")
	}
	if !reflect.DeepEqual(hits, map[string]int{"token-a": 1, "token-b": 1}) {
		t.Fatal(hits)
	}
}
