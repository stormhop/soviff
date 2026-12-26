package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestHostedGitLabPipelineRoutesScopeAndAllProjects(t *testing.T) {
	oldStore, oldClient := tracker.DefaultSecretStore, integrationHTTPClient
	tracker.DefaultSecretStore = &memorySecretStore{}
	t.Cleanup(func() { tracker.DefaultSecretStore = oldStore; integrationHTTPClient = oldClient })
	var server *httptest.Server
	server = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("PRIVATE-TOKEN") != "fixture" {
			t.Errorf("unexpected token for %s", r.URL.Path)
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /api/v4/projects/org/repo/merge_requests/31":
			fmt.Fprintf(w, "{\"iid\":31,\"state\":\"opened\",\"sha\":\"head-sha\",\"source_branch\":\"feature\",\"web_url\":%q,\"source_project_id\":10,\"target_project_id\":10}", server.URL+"/org/repo/-/merge_requests/31")
		case "GET /api/v4/projects/org/repo/merge_requests/31/pipelines":
			fmt.Fprint(w, "[{\"id\":9,\"project_id\":10,\"sha\":\"pipe-sha\",\"ref\":\"refs/merge-requests/31/head\",\"status\":\"failed\"}]")
		case "GET /api/v4/projects/org/repo/pipelines/9":
			fmt.Fprintf(w, "{\"id\":9,\"project_id\":10,\"sha\":\"pipe-sha\",\"ref\":\"refs/merge-requests/31/head\",\"status\":\"failed\",\"source\":\"merge_request_event\",\"web_url\":%q}", server.URL+"/org/repo/-/pipelines/9")
		case "GET /api/v4/projects/org/repo/pipelines/9/jobs":
			fmt.Fprintf(w, "[{\"id\":90,\"name\":\"test\",\"stage\":\"test\",\"status\":\"failed\",\"web_url\":%q}]", server.URL+"/org/repo/-/jobs/90")
		case "GET /api/v4/projects/org/repo/jobs/90":
			fmt.Fprintf(w, "{\"id\":90,\"name\":\"test\",\"status\":\"failed\",\"web_url\":%q,\"pipeline\":{\"id\":9,\"project_id\":10}}", server.URL+"/org/repo/-/jobs/90")
		case "GET /api/v4/projects/org/repo/jobs/90/trace":
			fmt.Fprint(w, "failed test trace")
		case "POST /api/v4/projects/org/repo/merge_requests/31/pipelines":
			fmt.Fprintf(w, "{\"id\":10,\"project_id\":10,\"sha\":\"head-sha\",\"ref\":\"refs/merge-requests/31/head\",\"status\":\"pending\",\"source\":\"merge_request_event\",\"web_url\":%q}", server.URL+"/org/repo/-/pipelines/10")
		case "POST /api/v4/projects/org/repo/pipelines/9/retry":
			fmt.Fprintf(w, "{\"id\":9,\"project_id\":10,\"sha\":\"pipe-sha\",\"ref\":\"refs/merge-requests/31/head\",\"status\":\"pending\",\"source\":\"merge_request_event\",\"web_url\":%q}", server.URL+"/org/repo/-/pipelines/9")
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL.String())
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	integrationHTTPClient = server.Client()
	account := tracker.HostedAccount{Provider: "GitLab", ID: "fixture-account", Host: strings.TrimPrefix(server.URL, "https://"), Login: "developer", Token: "fixture"}
	accounts := hostedAccounts{Accounts: []tracker.HostedAccount{account}}
	encoded, err := json.Marshal(accounts)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err = tracker.DefaultSecretStore.Save(ctx, hostedService, "Soviff", string(encoded)); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	repoPath := repo(t)
	run(t, repoPath, "remote", "add", "origin", server.URL+"/org/repo.git")
	if err = h.DB().AddProject(model.Project{ID: "local-project", Path: repoPath, SpaceID: "work"}); err != nil {
		t.Fatal(err)
	}
	saveSpaces(t, a, model.Space{ID: "work", Name: "Work", Accounts: map[string]string{"GitLab": account.ID}}, model.Space{ID: "other", Name: "Other", Accounts: map[string]string{"GitLab": "cli"}})
	base := Request{Provider: "GitLab", Account: tracker.Account{SiteID: account.ID}, ProjectID: "local-project", SpaceID: "work", Name: "org/repo", Offset: 31}
	value, err := a.hostedRoute(ctx, "hosted/inbox/pipelines", base)
	if err != nil {
		t.Fatal(err)
	}
	page, ok := value.(gitlab.PipelinePage)
	if !ok || page.HeadSHA != "head-sha" || len(page.Pipelines) != 1 || page.Pipelines[0].ID != 9 || !page.CanRun {
		t.Fatalf("unexpected project-scoped pipeline page %#v", value)
	}
	jobsRequest := base
	jobsRequest.PipelineID = 9
	jobsRequest.ExpectedSHA = "pipe-sha"
	value, err = a.hostedRoute(ctx, "hosted/inbox/pipeline/jobs", jobsRequest)
	if err != nil || len(value.(gitlab.JobPage).Jobs) != 1 || value.(gitlab.JobPage).Jobs[0].ID != 90 {
		t.Fatalf("unexpected project-scoped jobs %#v %v", value, err)
	}
	logRequest := jobsRequest
	logRequest.JobID = 90
	value, err = a.hostedRoute(ctx, "hosted/inbox/pipeline/log", logRequest)
	log, ok := value.(map[string]any)
	if err != nil || !ok || log["text"] != "failed test trace" || log["truncated"] != false {
		t.Fatalf("unexpected project-scoped log %#v %v", value, err)
	}
	createRequest := base
	createRequest.ExpectedSHA = "head-sha"
	value, err = a.hostedRoute(ctx, "hosted/inbox/pipeline/create", createRequest)
	if err != nil || value.(gitlab.Pipeline).ID != 10 {
		t.Fatalf("unexpected project-scoped create %#v %v", value, err)
	}
	retryRequest := jobsRequest
	value, err = a.hostedRoute(ctx, "hosted/inbox/pipeline/retry", retryRequest)
	if err != nil || value.(gitlab.Pipeline).Status != "pending" {
		t.Fatalf("unexpected project-scoped retry %#v %v", value, err)
	}
	all := base
	all.ProjectID = ""
	value, err = a.hostedRoute(ctx, "hosted/inbox/pipelines", all)
	if err != nil {
		t.Fatal(err)
	}
	if got := value.(gitlab.PipelinePage); len(got.Pipelines) != 1 {
		t.Fatalf("all-project MR was not loaded: %+v", got)
	}
	mismatch := base
	mismatch.Name = "org/other"
	if _, err = a.hostedRoute(ctx, "hosted/inbox/pipelines", mismatch); err == nil {
		t.Fatal("accepted repository name from a different project")
	}
	wrongSpace := base
	wrongSpace.SpaceID = "other"
	if _, err = a.hostedRoute(ctx, "hosted/inbox/pipelines", wrongSpace); err == nil {
		t.Fatal("accepted a project outside the selected space")
	}
	for _, route := range []string{"hosted/inbox/detail", "hosted/inbox/thread", "hosted/inbox/pipeline/retry"} {
		for _, bad := range []Request{wrongSpace, mismatch} {
			bad.Action, bad.Text = "comment", "Never send this"
			if _, err = a.hostedRoute(ctx, route, bad); err == nil {
				t.Fatalf("%s accepted a request outside the correct project and space", route)
			}
		}
	}
	staleAccount := base
	staleAccount.Account.SiteID = "missing"
	if _, err = a.hostedRoute(ctx, "hosted/inbox/pipelines", staleAccount); err == nil {
		t.Fatal("accepted a stale account")
	}
	invalidName := all
	invalidName.Name = "org/../repo"
	if _, err = a.hostedRoute(ctx, "hosted/inbox/pipelines", invalidName); err == nil {
		t.Fatal("accepted an invalid all-project repository")
	}
	if _, err = a.hostedRoute(ctx, "hosted/inbox/pipelines", Request{Provider: "GitHub", Account: tracker.Account{SiteID: account.ID}, Name: "org/repo", Offset: 31}); err == nil {
		t.Fatal("accepted a non-GitLab pipeline request")
	}
	badPage := all
	badPage.PipelinePage = 101
	if _, err = a.hostedRoute(ctx, "hosted/inbox/pipelines", badPage); err == nil {
		t.Fatal("accepted a pipeline page outside the supported range")
	}
	badMR := all
	badMR.Offset = 0
	if _, err = a.hostedRoute(ctx, "hosted/inbox/pipelines", badMR); err == nil {
		t.Fatal("accepted an invalid merge request IID")
	}
	run(t, repoPath, "remote", "set-url", "origin", "https://elsewhere.test/org/repo.git")
	if _, err = a.hostedRoute(ctx, "hosted/inbox/pipelines", base); err == nil {
		t.Fatal("accepted a project on a different GitLab host")
	}
}

func TestHostedGitLabPipelineAllProjectsWithGLab(t *testing.T) {
	t.Setenv("GITLAB_HOST", "")
	dir := t.TempDir()
	script := `#!/bin/sh
case "$*" in
  *merge_requests/31/pipelines*) printf '[{"id":9,"sha":"pipe-sha","ref":"refs/merge-requests/31/head","status":"failed"}]';;
  *merge_requests/31) printf '{"iid":31,"state":"opened","sha":"head-sha","source_branch":"feature","web_url":"https://gitlab.com/org/repo/-/merge_requests/31","source_project_id":10,"target_project_id":10}';;
  *) exit 5;;
esac
`
	testcli.Script(t, filepath.Join(dir, "glab"), script)
	testcli.PrependPath(t, dir)
	a := spaceAPI(t, map[string]string{"GitLab": "cli"})
	request := Request{Provider: "GitLab", SpaceID: "work", Name: "org/repo", Offset: 31}
	value, err := a.hostedRoute(context.Background(), "hosted/inbox/pipelines", request)
	page, ok := value.(gitlab.PipelinePage)
	if err != nil || !ok || page.HeadSHA != "head-sha" || len(page.Pipelines) != 1 || page.Pipelines[0].ID != 9 {
		t.Fatalf("unexpected glab all-project pipeline response %#v %v", value, err)
	}
}

func TestGitLabCLIServerFromSettingsAndProjectOrigin(t *testing.T) {
	t.Setenv("GITLAB_HOST", "https://gitlab.example.test/")
	dir := t.TempDir()
	testcli.Script(t, filepath.Join(dir, "glab"), `#!/bin/sh
case "$*" in
  "auth status --hostname gitlab.example.test") exit 0;;
  "api --hostname gitlab.example.test projects/org%2Frepo/merge_requests/31") printf '{"iid":31,"state":"opened","source_branch":"branch","sha":"head","source_project_id":3,"target_project_id":3,"web_url":"https://gitlab.example.test/org/repo/-/merge_requests/31"}';;
  "api --hostname gitlab.example.test projects/org%2Frepo/merge_requests/31/pipelines?"*) printf '[]';;
  *) exit 7;;
esac
`)
	testcli.PrependPath(t, dir)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	path := repo(t)
	run(t, path, "remote", "add", "origin", "git@gitlab.example.test:org/repo.git")
	if err := h.DB().AddProject(model.Project{ID: "project", Path: path, SpaceID: "work"}); err != nil {
		t.Fatal(err)
	}
	saveSpaces(t, a, model.Space{ID: "work", Name: "Work", Accounts: map[string]string{"GitLab": "cli"}})
	ctx := context.Background()
	r := Request{Provider: "GitLab", ProjectID: "project", SpaceID: "work", Name: "org/repo", Offset: 31}
	if source, err := a.hostedRoute(ctx, "hosted/source", r); err != nil || source != "GitLab" {
		t.Fatalf("source %v %v", source, err)
	}
	page, err := a.hostedRoute(ctx, "hosted/inbox/pipelines", r)
	if err != nil || page.(gitlab.PipelinePage).HeadSHA != "head" {
		t.Fatalf("pipeline page %#v %v", page, err)
	}
	t.Setenv("GITLAB_HOST", "https://gitlab.example.test/other")
	if _, err := a.hostedRoute(ctx, "hosted/inbox/pipelines", r); err == nil {
		t.Fatal("invalid CLI host")
	}
	t.Setenv("GITLAB_HOST", "")
	if _, err := a.hostedRoute(ctx, "hosted/inbox/pipelines", r); err == nil {
		t.Fatal("unconfigured custom host")
	}
}
