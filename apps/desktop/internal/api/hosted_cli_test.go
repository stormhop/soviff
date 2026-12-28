package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

type hostedCLIFixture struct {
	t      *testing.T
	h      *Harness
	p      model.Project
	caller string
	writes []string
}

func (f *hostedCLIFixture) call(provider, command string, change bool, flags orchestration.Flags) (string, error) {
	f.t.Helper()
	value, err := f.h.cliHosted(f.t.Context(), f.caller, provider, command, change, flags)
	raw, _ := json.Marshal(value)
	if strings.Contains(string(raw), "secret-token") || err != nil && strings.Contains(err.Error(), "secret-token") {
		f.t.Fatal("token leaked to the agent")
	}
	return string(raw), err
}

func (f *hostedCLIFixture) want(provider, command string, change bool, flags orchestration.Flags, parts ...string) {
	f.t.Helper()
	out, err := f.call(provider, command, change, flags)
	if err != nil {
		f.t.Fatal(command, err)
	}
	for _, part := range parts {
		if !strings.Contains(out, part) {
			f.t.Fatalf("%s: missing %s in %s", command, part, out)
		}
	}
}

func (f *hostedCLIFixture) fail(code, provider, command string, change bool, flags orchestration.Flags) {
	f.t.Helper()
	_, err := f.call(provider, command, change, flags)
	if failure := orchestration.Failed(err).Error; err == nil || failure.Code != code {
		f.t.Fatalf("%s: expected %s, got %v", command, code, err)
	}
}

func newHostedCLIFixture(t *testing.T, provider string, respond func(r *http.Request, body string) string) *hostedCLIFixture {
	t.Helper()
	h, p := stageFourFixture(t)
	f := &hostedCLIFixture{t: t, h: h, p: p}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization")+r.Header.Get("Private-Token") == "" {
			t.Error("missing token")
		}
		body, _ := io.ReadAll(r.Body)
		if r.Method != "GET" && (!strings.HasSuffix(r.URL.Path, "/graphql") || strings.Contains(string(body), "mutation")) {
			f.writes = append(f.writes, r.Method+" "+r.URL.Path+" "+string(body))
		}
		out := respond(r, string(body))
		if out == "" {
			http.NotFound(w, r)
			return
		}
		fmt.Fprint(w, out)
	}))
	t.Cleanup(server.Close)
	oldStore, oldClient := tracker.DefaultSecretStore, integrationHTTPClient
	tracker.DefaultSecretStore, integrationHTTPClient = &memorySecretStore{}, server.Client()
	t.Cleanup(func() { tracker.DefaultSecretStore, integrationHTTPClient = oldStore, oldClient })
	host := strings.TrimPrefix(server.URL, "https://")
	raw, _ := json.Marshal(hostedAccounts{Accounts: []tracker.HostedAccount{{ID: "me", Provider: provider, Host: host, Login: "me", Token: "secret-token"}}})
	if err := tracker.DefaultSecretStore.Save(t.Context(), hostedService, "Soviff", string(raw)); err != nil {
		t.Fatal(err)
	}
	run(t, p.Path, "remote", "add", "origin", server.URL+"/org/app.git")
	saveSpaces(t, &API{Harness: h, Store: h.store}, model.Space{ID: model.DefaultSpaceID, Name: "Work", Accounts: map[string]string{provider: "me"}})
	if _, err := h.db.UpdateProject(p.ID, func(p *model.Project) error { p.SpaceID = model.DefaultSpaceID; return nil }); err != nil {
		t.Fatal(err)
	}
	workspaces, err := h.db.Workspaces(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	thread, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: workspaces[0].ID, Title: "Agent"})
	if err != nil {
		t.Fatal(err)
	}
	f.caller = thread.ID
	return f
}

func (f *hostedCLIFixture) allow() {
	f.t.Helper()
	settings := f.h.currentAppSettings()
	settings.Spaces[0].AgentWrites = map[string]bool{"GitHub": true, "GitLab": true}
	raw, _ := json.Marshal(settings)
	if err := f.h.db.SetSetting(appSettingsKey, string(raw)); err != nil {
		f.t.Fatal(err)
	}
}

func TestGitLabCommandsForAgents(t *testing.T) {
	f := newHostedCLIFixture(t, "GitLab", func(r *http.Request, body string) string {
		base := "/api/v4/projects/org/app/"
		switch r.Method + " " + r.URL.Path {
		case "GET /api/v4/issues":
			return `[{"iid":9,"title":"Elsewhere","state":"opened","references":{"full":"org/other#9"}}]`
		case "GET " + base + "issues":
			if q := r.URL.Query(); q.Get("scope") != "assigned_to_me" || q.Get("state") != "opened" || q.Get("search") != "login" {
				t.Error(r.URL)
			}
			return `[{"iid":42,"title":"Login fails","state":"opened","references":{"full":"org/app#42"}}]`
		case "GET " + base + "issues/42":
			return `{"iid":42,"title":"Login fails","description":"Steps","state":"opened","author":{"username":"kim"}}`
		case "GET " + base + "issues/42/notes":
			return `[{"id":1,"body":"assigned to kim","system":true},{"id":2,"body":"Still broken","author":{"username":"sam"}}]`
		case "POST /api/graphql":
			return `{"data":{"project":{"b0":{"nodes":[{"iid":"31","title":"Fix login","state":"opened","headPipeline":{"id":"gid://gitlab/Ci::Pipeline/5","status":"FAILED"}}]}}}}`
		case "GET " + base + "pipelines/5/jobs":
			return `[{"id":918273,"name":"unit","status":"failed"}]`
		case "GET " + base + "merge_requests/31/discussions":
			return `[{"id":"abc","notes":[{"id":7,"body":"Rename this","resolvable":true,"author":{"username":"kim"},"position":{"new_path":"a.ts","new_line":3}}]}]`
		case "GET " + base + "merge_requests/31":
			return `{"iid":31,"title":"Fix login","description":"Why","state":"opened","source_branch":"fix","target_branch":"main"}`
		case "GET " + base + "merge_requests/31/notes":
			return `[]`
		case "GET " + base + "merge_requests/31/diffs":
			return `[{"new_path":"a.ts","old_path":"a.ts","diff":"+one"},{"new_path":"b.ts","old_path":"b.ts","diff":"+two"}]`
		case "GET " + base + "jobs/918273/trace":
			return "FAIL login_test"
		case "POST " + base + "issues":
			return `{"web_url":"https://gitlab.test/org/app/-/issues/43"}`
		case "POST " + base + "issues/42/notes", "POST " + base + "merge_requests/31/discussions/abc/notes":
			return `{"id":88}`
		case "POST " + base + "merge_requests":
			return `{"web_url":"https://gitlab.test/org/app/-/merge_requests/32"}`
		}
		return ""
	})
	f.want("GitLab", "issue-list", false, orchestration.Flags{"query": "login"}, `"number":42`, `"repo":"org/app"`)
	f.want("GitLab", "issue-list", false, orchestration.Flags{"repo": "all"}, "org/other")
	f.want("GitLab", "issue-show", false, orchestration.Flags{"number": "#42"}, "Steps", "Still broken")
	if out, _ := f.call("GitLab", "issue-show", false, orchestration.Flags{"number": "42"}); strings.Contains(out, "assigned to kim") {
		t.Fatal("system notes are shown", out)
	}
	f.want("GitLab", "mr-show", false, orchestration.Flags{"number": "31"}, `"base":"main"`, `"logId":"918273"`, `"id":"abc"`, `"line":3`)
	f.want("GitLab", "mr-diff", false, orchestration.Flags{"number": "31", "path": "b.ts"}, "+two")
	f.fail("not_found", "GitLab", "mr-diff", false, orchestration.Flags{"number": "31", "path": "c.ts"})
	f.want("GitLab", "job-log", false, orchestration.Flags{"id": "918273"}, "FAIL login_test")
	f.fail("invalid_argument", "GitLab", "job-log", false, orchestration.Flags{"id": "../../user"})
	f.fail("invalid_argument", "GitLab", "issue-show", false, orchestration.Flags{"number": "42", "repo": "org/../app"})
	f.fail("invalid_argument", "GitLab", "issue-show", false, orchestration.Flags{"number": "42", "repo": "all"})
	f.fail("invalid_argument", "GitLab", "issue-list", false, orchestration.Flags{"repo": "all", "filter": "all"})
	f.fail("not_connected", "GitHub", "issue-show", false, orchestration.Flags{"number": "1"})
	f.fail("disabled", "GitLab", "issue-comment", true, orchestration.Flags{"number": "42", "body": "Done"})
	if len(f.writes) != 0 {
		t.Fatal("changes without permission", f.writes)
	}
	f.allow()
	f.want("GitLab", "issue-create", true, orchestration.Flags{"title": "New", "labels": "bug, login"}, "issues/43")
	f.want("GitLab", "issue-comment", true, orchestration.Flags{"number": "42", "body": "Done"}, `"comment":"88"`)
	f.want("GitLab", "mr-reply", true, orchestration.Flags{"number": "31", "thread": "abc", "body": "Renamed"}, `"done":"reply"`)
	f.fail("not_found", "GitLab", "mr-reply", true, orchestration.Flags{"number": "31", "thread": "other", "body": "Renamed"})
	f.fail("invalid_argument", "GitLab", "issue-comment", true, orchestration.Flags{"number": "42", "body": " "})
	if len(f.writes) != 3 || !strings.Contains(f.writes[0], "bug,login") {
		t.Fatal(f.writes)
	}
	run(t, f.p.Path, "checkout", "-b", "fix")
	flags := orchestration.Flags{"title": "Fix login", "base": "main", "draft": "true"}
	f.fail("not_pushed", "GitLab", "mr-create", true, flags)
	run(t, f.p.Path, "update-ref", "refs/remotes/origin/fix", "HEAD")
	f.want("GitLab", "mr-create", true, flags, "merge_requests/32", `"branch":"fix"`)
	if last := f.writes[len(f.writes)-1]; !strings.Contains(last, "Draft: Fix login") || !strings.Contains(last, `"target_branch":"main"`) {
		t.Fatal(last)
	}
	f.fail("invalid_argument", "GitLab", "mr-create", true, orchestration.Flags{"title": "Fix", "base": "fix"})
	snap, err := f.h.GetThread(f.caller)
	if err != nil {
		t.Fatal(err)
	}
	note := f.h.connectedServices(f.h.currentAppSettings(), snap.Thread)
	if !strings.Contains(note, `"$SOVIFF_CLI_COMMAND" skills get gitlab`) || strings.Contains(note, "GitHub") || strings.Contains(note, "Jira") {
		t.Fatalf("services note = %q", note)
	}
}

func TestGitHubCommandsForAgents(t *testing.T) {
	f := newHostedCLIFixture(t, "GitHub", func(r *http.Request, body string) string {
		base := "/api/v3/repos/org/app/"
		switch r.Method + " " + r.URL.Path {
		case "GET /api/v3/search/issues":
			if q := r.URL.Query().Get("q"); q != "is:pr is:merged repo:org/app review-requested:@me login" {
				t.Error(q)
			}
			return `{"items":[{"number":31,"title":"Fix login","state":"closed","html_url":"https://github.test/org/app/pull/31"}]}`
		case "GET " + base + "issues/42":
			return `{"title":"Login fails","body":"Steps","state":"open","user":{"login":"kim"}}`
		case "GET " + base + "issues/31":
			return `{"title":"Fix login","pull_request":{}}`
		case "GET " + base + "issues/42/comments":
			return `[{"body":"Still broken","user":{"login":"sam"}}]`
		case "GET " + base + "issues/31/comments":
			return `[]`
		case "GET " + base + "pulls/31":
			return `{"title":"Fix login","body":"Why","state":"open","head":{"ref":"fix"},"base":{"ref":"main"}}`
		case "POST /api/graphql":
			if strings.Contains(body, "resolveReviewThread") {
				return `{"data":{}}`
			}
			return `{"data":{"repository":{"b0":{"number":31,"title":"Fix login","state":"OPEN","reviewThreads":{"nodes":[{"id":"T1","path":"a.ts","line":3,"comments":{"nodes":[{"id":"C1","body":"Rename this","author":{"login":"kim"}}]}}]}}}}}`
		case "GET " + base + "actions/runs/77/jobs":
			return `{"jobs":[{"name":"unit","conclusion":"failure"}]}`
		case "POST " + base + "issues/31/comments":
			return `{"html_url":"https://github.test/c/1"}`
		}
		return ""
	})
	f.want("GitHub", "pr-list", false, orchestration.Flags{"filter": "review", "state": "merged", "query": "login"}, `"number":31`)
	f.want("GitHub", "issue-show", false, orchestration.Flags{"number": "42"}, "Steps", "Still broken")
	f.fail("invalid_argument", "GitHub", "issue-show", false, orchestration.Flags{"number": "31"})
	f.want("GitHub", "pr-show", false, orchestration.Flags{"number": "31"}, `"branch":"fix"`, `"id":"T1"`, "Rename this")
	f.want("GitHub", "job-log", false, orchestration.Flags{"id": "77"}, "unit")
	f.fail("disabled", "GitHub", "pr-resolve", true, orchestration.Flags{"number": "31", "thread": "T1"})
	f.allow()
	f.want("GitHub", "pr-comment", true, orchestration.Flags{"number": "31", "body": "Ready"}, "https://github.test/c/1")
	f.want("GitHub", "pr-resolve", true, orchestration.Flags{"number": "31", "thread": "T1"}, `"done":"resolve"`)
	f.fail("not_found", "GitHub", "pr-resolve", true, orchestration.Flags{"number": "31", "thread": "T2"})
	if len(f.writes) != 2 {
		t.Fatal(f.writes)
	}
}
