package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func issueAPI(t *testing.T, provider string, handler http.HandlerFunc) func(route string, r Request) (any, error) {
	t.Helper()
	old, client := tracker.DefaultSecretStore, integrationHTTPClient
	tracker.DefaultSecretStore = &memorySecretStore{}
	t.Cleanup(func() { tracker.DefaultSecretStore, integrationHTTPClient = old, client })
	server := httptest.NewTLSServer(handler)
	t.Cleanup(server.Close)
	integrationHTTPClient = server.Client()
	raw, err := json.Marshal(hostedAccounts{Accounts: []tracker.HostedAccount{{Provider: provider, ID: "work", Token: "fixture", Host: strings.TrimPrefix(server.URL, "https://")}}})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err = tracker.DefaultSecretStore.Save(ctx, hostedService, "Soviff", string(raw)); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	t.Cleanup(func() { h.Close() })
	a := &API{Harness: h, Store: h.store}
	path := repo(t)
	run(t, path, "remote", "add", "origin", server.URL+"/org/app.git")
	if err = h.DB().AddProject(model.Project{ID: "app", SpaceID: "office", Path: path}); err != nil {
		t.Fatal(err)
	}
	saveSpaces(t, a, model.Space{ID: "office", Name: "Office", Accounts: map[string]string{provider: "work"}})
	return func(route string, r Request) (any, error) {
		r.Provider, r.SpaceID, r.Account = provider, "office", tracker.Account{SiteID: "work"}
		return a.hostedRoute(ctx, route, r)
	}
}

func TestGitHubIssueTemplatesAndCreate(t *testing.T) {
	refuse := false
	call := issueAPI(t, "GitHub", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		switch r.Method + " " + r.URL.Path {
		case "POST /api/graphql":
			if strings.Contains(string(body), `"name":".github"`) {
				t.Error("own templates must win over shared ones")
			}
			fmt.Fprint(w, `{"data":{"repository":{"viewerPermission":"WRITE","isSecurityPolicyEnabled":true,"folder":{"entries":[{"name":"bug.md","object":{"text":"---\nname: Bug\n---\nSteps"}},{"name":"config.yml","object":{"text":"blank_issues_enabled: false"}}]}}}}`)
		case "GET /api/v3/repos/org/app/private-vulnerability-reporting":
			http.NotFound(w, r)
		case "POST /api/v3/repos/org/app/issues":
			if refuse {
				w.WriteHeader(422)
				fmt.Fprint(w, `{"message":"Validation Failed","errors":[{"resource":"Issue","field":"assignees","code":"invalid"}]}`)
				return
			}
			if string(body) != `{"assignees":["octocat"],"body":"Steps","labels":["bug"],"milestone":4,"title":"Crash"}` {
				t.Errorf("body = %s", body)
			}
			fmt.Fprint(w, `{"number":7,"html_url":"https://github.test/org/app/issues/7"}`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	})
	value, err := call("hosted/inbox/issue/form", Request{ProjectID: "app"})
	if err != nil {
		t.Fatal(err)
	}
	form := value.(github.IssueForm)
	if len(form.Templates) != 1 || form.Templates[0].Body != "Steps" || form.Blank || !form.Maintainer || !form.Triage || !strings.HasSuffix(form.SecurityURL, "/org/app/security/policy") {
		t.Fatalf("form = %+v", form)
	}
	issue := github.NewIssue{Title: "Crash", Body: "Steps", Labels: []string{"bug"}, Assignees: []string{"octocat"}, Milestone: 4}
	value, err = call("hosted/inbox/issue/create", Request{ProjectID: "app", NewIssue: issue})
	if err != nil || value.(github.CreatedIssue).Number != 7 {
		t.Fatal(value, err)
	}
	refuse = true
	if _, err = call("hosted/inbox/issue/create", Request{ProjectID: "app", NewIssue: issue}); err == nil || !strings.Contains(err.Error(), "Validation Failed; assignees invalid") {
		t.Fatal(err)
	}
	if _, err = call("hosted/inbox/issue/create", Request{ProjectID: "app"}); err == nil {
		t.Fatal("accepted an issue without a title")
	}
	if _, err = call("hosted/inbox/issue/form", Request{}); err == nil {
		t.Fatal("accepted a request without a repository")
	}
}

func TestGitLabIssueTemplatesLabelsAndCreate(t *testing.T) {
	call := issueAPI(t, "GitLab", func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.EscapedPath() {
		case "GET /api/v4/projects/org%2Fapp/templates/issues":
			fmt.Fprint(w, `[{"key":"Bug","name":"Bug"},{"key":"New idea","name":"New idea"}]`)
		case "GET /api/v4/projects/org%2Fapp/templates/issues/Bug":
			fmt.Fprint(w, `{"name":"Bug","content":"/label ~bug"}`)
		case "GET /api/v4/projects/org%2Fapp/templates/issues/New%20idea":
			fmt.Fprint(w, `{"name":"New idea","content":"## Goal"}`)
		case "GET /api/v4/projects/org%2Fapp/labels":
			fmt.Fprint(w, `[{"name":"bug","color":"#ff0000"}]`)
		case "GET /api/v4/users":
			fmt.Fprint(w, `[{"id":31,"username":"anna"}]`)
		case "POST /api/v4/projects/org%2Fapp/issues":
			body, _ := io.ReadAll(r.Body)
			if string(body) != `{"assignee_ids":[31],"description":"Steps","labels":"bug,ui","milestone_id":9,"title":"Crash"}` {
				t.Errorf("body = %s", body)
			}
			fmt.Fprint(w, `{"iid":12,"web_url":"https://gitlab.test/org/app/-/issues/12"}`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	})
	value, err := call("hosted/inbox/issue/form", Request{ProjectID: "app"})
	if err != nil {
		t.Fatal(err)
	}
	if form := value.(github.IssueForm); len(form.Templates) != 2 || form.Templates[1].Body != "## Goal" || !form.Blank {
		t.Fatalf("form = %+v", form)
	}
	if _, err = call("hosted/inbox/labels", Request{ProjectID: "app"}); err != nil {
		t.Fatal(err)
	}
	value, err = call("hosted/inbox/issue/create", Request{ProjectID: "app", NewIssue: github.NewIssue{Title: "Crash", Body: "Steps", Labels: []string{"bug", "ui"}, Assignees: []string{"anna"}, Milestone: 9}})
	if err != nil || value.(github.CreatedIssue).Number != 12 {
		t.Fatal(value, err)
	}
}

func TestGitHubReviewFormCompareAndCreate(t *testing.T) {
	var sent []string
	call := issueAPI(t, "GitHub", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		switch r.Method + " " + r.URL.EscapedPath() {
		case "POST /api/graphql":
			if strings.Contains(string(body), "refs(") {
				fmt.Fprint(w, `{"data":{"repository":{"refs":{"nodes":[{"name":"fix/login"},{"name":"main"}]}}}}`)
				return
			}
			fmt.Fprint(w, `{"data":{"repository":{"viewerPermission":"WRITE","defaultBranchRef":{"name":"main"},"pullRequestTemplates":[{"filename":".github/pull_request_template.md","body":"## Why"}]}}}`)
		case "GET /api/v3/repos/org/app/compare/main...fix%2Flogin":
			fmt.Fprint(w, `{"total_commits":2,"files":[{"filename":"a.go"}],"commits":[{"sha":"a1","commit":{"message":"First","author":{"name":"Kim"}}},{"sha":"b2","commit":{"message":"Second","author":{"name":"Kim"}}}]}`)
		case "GET /api/v3/repos/org/app/pulls":
			if r.URL.Query().Get("head") != "org:fix/login" {
				t.Error(r.URL)
			}
			fmt.Fprint(w, `[{"number":5,"html_url":"https://github.test/org/app/pull/5"}]`)
		case "POST /api/v3/repos/org/app/pulls":
			sent = append(sent, string(body))
			fmt.Fprint(w, `{"number":6,"html_url":"https://github.test/org/app/pull/6"}`)
		case "PATCH /api/v3/repos/org/app/issues/6":
			sent = append(sent, string(body))
			fmt.Fprint(w, `{}`)
		case "POST /api/v3/repos/org/app/pulls/6/requested_reviewers":
			w.WriteHeader(422)
			fmt.Fprint(w, `{"message":"Review cannot be requested from pull request author."}`)
		case "GET /api/v3/repos/org/app/commits/" + strings.Repeat("a", 40):
			fmt.Fprint(w, `{"sha":"a","files":[{"filename":"a.go","status":"added","patch":"@@ -0,0 +1 @@\n+a"}]}`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	})
	value, err := call("hosted/inbox/review/form", Request{ProjectID: "app"})
	if form, _ := value.(github.ReviewForm); err != nil || form.DefaultBranch != "main" || len(form.Templates) != 1 || form.Templates[0].Name != "pull_request_template" || !form.Triage {
		t.Fatal(value, err)
	}
	value, err = call("hosted/inbox/options", Request{ProjectID: "app", ID: "sourceBranch", Search: "fix"})
	if options, _ := value.([]filterOption); err != nil || len(options) != 2 || options[0].Name != "fix/login" {
		t.Fatal(value, err)
	}
	review := github.NewReview{Title: "Fix login", Base: "main", Head: "fix/login", Labels: []string{"bug"}, Reviewers: []string{"kim"}}
	value, err = call("hosted/inbox/review/compare", Request{ProjectID: "app", NewReview: review})
	if diff, _ := value.(github.Comparison); err != nil || diff.Total != 2 || diff.Files != 1 || diff.Commits[0].Message != "Second" || diff.Existing == nil || diff.Existing.Number != 5 {
		t.Fatal(value, err)
	}
	value, err = call("hosted/create-pr", Request{ProjectID: "app", NewReview: review})
	if saved, _ := value.(github.CreatedReview); err != nil || saved.Number != 6 || !strings.Contains(saved.Warning, "Review cannot be requested") {
		t.Fatal(value, err)
	}
	if strings.Join(sent, "") != `{"base":"main","body":"","draft":false,"head":"fix/login","title":"Fix login"}{"labels":["bug"]}` {
		t.Fatal(sent)
	}
	review.Base = review.Head
	if _, err = call("hosted/create-pr", Request{ProjectID: "app", NewReview: review}); err == nil {
		t.Fatal("accepted the same branch on both sides")
	}
	value, err = call("hosted/inbox/diff", Request{ProjectID: "app", Offset: 6, CommitSHA: strings.Repeat("a", 40)})
	if files, _ := value.([]reviewFile); err != nil || len(files) != 1 || files[0].Status != "added" {
		t.Fatal(value, err)
	}
	if _, err = call("hosted/inbox/diff", Request{ProjectID: "app", Offset: 6, CommitSHA: "../x"}); err == nil {
		t.Fatal("accepted an invalid commit")
	}
}

func TestGitLabReviewFormCompareAndCreate(t *testing.T) {
	conflict := false
	call := issueAPI(t, "GitLab", func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.EscapedPath() {
		case "GET /api/v4/projects/org%2Fapp":
			fmt.Fprint(w, `{"default_branch":"develop","remove_source_branch_after_merge":true,"squash_option":"default_on"}`)
		case "GET /api/v4/projects/org%2Fapp/templates/merge_requests":
			http.NotFound(w, r)
		case "GET /api/v4/projects/org%2Fapp/repository/compare":
			fmt.Fprint(w, `{"commits":[{"id":"a1","message":"First\n"},{"id":"b2","message":"Second\n"}],"diffs":[{},{}]}`)
		case "GET /api/v4/projects/org%2Fapp/merge_requests":
			fmt.Fprint(w, `[]`)
		case "GET /api/v4/users":
			fmt.Fprint(w, `[{"id":31,"username":"anna"}]`)
		case "POST /api/v4/projects/org%2Fapp/merge_requests":
			if conflict {
				w.WriteHeader(409)
				fmt.Fprint(w, `{"message":["Another open merge request already exists for this source branch: !9"]}`)
				return
			}
			body, _ := io.ReadAll(r.Body)
			if string(body) != `{"description":"","labels":"bug","remove_source_branch":true,"reviewer_ids":[31],"source_branch":"fix","squash":false,"target_branch":"develop","title":"Draft: Fix"}` {
				t.Errorf("body = %s", body)
			}
			fmt.Fprint(w, `{"iid":10,"web_url":"https://gitlab.test/org/app/-/merge_requests/10"}`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	})
	value, err := call("hosted/inbox/review/form", Request{ProjectID: "app"})
	if form, _ := value.(github.ReviewForm); err != nil || form.DefaultBranch != "develop" || !form.RemoveSource || form.Squash != "default_on" {
		t.Fatal(value, err)
	}
	no, yes := false, true
	review := github.NewReview{Title: "Fix", Base: "develop", Head: "fix", Draft: true, Labels: []string{"bug"}, Reviewers: []string{"anna"}, Squash: &no, RemoveSource: &yes}
	value, err = call("hosted/inbox/review/compare", Request{ProjectID: "app", NewReview: review})
	if diff, _ := value.(github.Comparison); err != nil || diff.Total != 2 || diff.Files != 2 || diff.Commits[0].Message != "Second" || diff.Existing != nil {
		t.Fatal(value, err)
	}
	value, err = call("hosted/create-pr", Request{ProjectID: "app", NewReview: review})
	if saved, _ := value.(github.CreatedReview); err != nil || saved.Number != 10 {
		t.Fatal(value, err)
	}
	conflict = true
	if _, err = call("hosted/create-pr", Request{ProjectID: "app", NewReview: review}); err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Fatal(err)
	}
}

func TestCompareCheckoutIncludesUnpushedCommits(t *testing.T) {
	path := repo(t)
	run(t, path, "update-ref", "refs/remotes/origin/main", "HEAD")
	run(t, path, "commit", "--allow-empty", "-m", "Local work\n\nDetails")
	diff, err := compareCheckout(context.Background(), path, "main")
	if err != nil || diff.Total != 1 || len(diff.Commits) != 1 || diff.Commits[0].Message != "Local work\n\nDetails" || diff.Files != 0 {
		t.Fatal(diff, err)
	}
	if _, err := compareCheckout(context.Background(), path, "missing"); err == nil {
		t.Fatal("accepted a missing branch")
	}
}
