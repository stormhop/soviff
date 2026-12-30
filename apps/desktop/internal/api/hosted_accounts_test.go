package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

type failedHostedTransport struct{ err error }

func (t failedHostedTransport) RoundTrip(*http.Request) (*http.Response, error) {
	return nil, t.err
}

func TestHostedInboxRequestErrors(t *testing.T) {
	oldStore, oldClient := tracker.DefaultSecretStore, integrationHTTPClient
	tracker.DefaultSecretStore = &memorySecretStore{}
	t.Cleanup(func() { tracker.DefaultSecretStore = oldStore; integrationHTTPClient = oldClient })
	for _, tc := range []struct {
		provider, route, code string
		err                   error
	}{
		{"GitHub", "hosted/inbox", "hosted_timeout", context.DeadlineExceeded},
		{"GitLab", "hosted/inbox/issues", "hosted_unreachable", &net.DNSError{Err: "no such host"}},
	} {
		t.Run(tc.provider, func(t *testing.T) {
			integrationHTTPClient = &http.Client{Transport: failedHostedTransport{tc.err}}
			account := tracker.HostedAccount{Provider: tc.provider, ID: "test", Host: "private.example.test"}
			accounts := hostedAccounts{Accounts: []tracker.HostedAccount{account}}
			raw, err := json.Marshal(accounts)
			if err != nil {
				t.Fatal(err)
			}
			ctx := context.Background()
			if err = tracker.DefaultSecretStore.Save(ctx, hostedService, "Soviff", string(raw)); err != nil {
				t.Fatal(err)
			}
			req := Request{Provider: tc.provider, Account: tracker.Account{SiteID: account.ID}, Search: "private-filter"}
			req.SpaceID = "work"
			_, err = spaceAPI(t, map[string]string{tc.provider: account.ID}).hostedRoute(ctx, tc.route, req)
			if errorCode(err) != tc.code || strings.Contains(err.Error(), "private") {
				t.Fatalf("unexpected error %v (code %q)", err, errorCode(err))
			}
		})
	}
}

func TestHostedTaskError(t *testing.T) {
	for _, err := range []error{nil, context.Canceled, errors.New("Active account has changed")} {
		if got := hostedTaskError(err); got != err {
			t.Fatalf("unexpected replacement of %v with %v", err, got)
		}
	}
	var data any
	if err := hostedTaskError(json.Unmarshal([]byte("<html>"), &data)); errorCode(err) != "hosted_invalid_response" {
		t.Fatal(err)
	}
	if err := hostedTaskError(context.DeadlineExceeded); errorCode(err) != "hosted_timeout" {
		t.Fatal(err)
	}
}

func TestHostedAccountScope(t *testing.T) {
	oldStore, oldClient := tracker.DefaultSecretStore, integrationHTTPClient
	tracker.DefaultSecretStore = &memorySecretStore{}
	t.Cleanup(func() { tracker.DefaultSecretStore = oldStore; integrationHTTPClient = oldClient })
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		login := strings.TrimPrefix(r.Header.Get("Private-Token"), "secret-")
		if login == "" {
			t.Error("missing access token")
		}
		switch r.URL.Path {
		case "/api/v4/user":
			fmt.Fprintf(w, `{"username":%q,"id":1}`, login)
		case "/api/v4/issues":
			q := r.URL.Query()
			if q.Get("state") != "closed" || q.Get("scope") != "assigned_to_me" || q.Get("labels") != "needs review" || q.Get("page") != "2" {
				t.Error(r.URL)
			}
			fmt.Fprint(w, `[{"iid":31,"state":"closed","references":{"full":"org/group/repo#31"}}]`)
		case "/api/v4/merge_requests":
			if r.URL.Query().Get("scope") != "assigned_to_me" {
				t.Error(r.URL)
			}
			fmt.Fprintf(w, `[{"iid":31,"title":%q,"references":{"full":"org/group/repo!31"},"web_url":"https://example.test/org/group/repo/-/merge_requests/31"}]`, login)
		case "/api/graphql":
			var body struct {
				Query     string
				Variables map[string]any
			}
			if json.NewDecoder(r.Body).Decode(&body) != nil || body.Query == "" {
				t.Error("missing GraphQL query")
			}
			if strings.Contains(body.Query, "InboxSummary") {
				fmt.Fprint(w, `{"data":{"r0":{"item":{"threads":{"nodes":[{"resolvable":true,"resolved":false}]},"headPipeline":{"status":"SUCCESS"}}}}}`)
				return
			}
			if strings.Contains(body.Query, "ONLY_COMMENTS") {
				if body.Variables["path"] != "org/group/repo" || body.Variables["iid"] != "31" {
					t.Error(body.Variables)
				}
				fmt.Fprint(w, `{"data":{"project":{"mergeRequest":{"notes":{"nodes":[]}}}}}`)
				return
			}
			if body.Variables["path"] != "org/group/repo" || body.Variables["b0"] != "31" {
				t.Error(body.Variables)
			}
			fmt.Fprint(w, `{"data":{"project":{"b0":{"nodes":[{"iid":"31","title":"Test","state":"opened"}]}}}}`)
		case "/api/v4/projects/org/group/repo/merge_requests/31":
			fmt.Fprintf(w, `{"iid":31,"title":%q,"state":"opened","sha":%q,"web_url":"https://%s/org/group/repo/-/merge_requests/31","diff_refs":{"base_sha":%q,"start_sha":%q,"head_sha":%q}}`, login, strings.Repeat("a", 40), r.Host, strings.Repeat("b", 40), strings.Repeat("c", 40), strings.Repeat("a", 40))
		case "/api/v4/projects/org/group/repo/merge_requests/31/approvals":
			fmt.Fprint(w, `{"user_can_approve":true,"user_has_approved":false,"approved_by":[]}`)
		case "/api/v4/projects/org/group/repo/merge_requests/31/diffs":
			fmt.Fprint(w, `[{"new_path":"index.ts","old_path":"index.ts","diff":"@@ -1 +1 @@\n-a\n+b"}]`)
		case "/api/v4/projects/org/group/repo/merge_requests/31/discussions":
			fmt.Fprint(w, `[{"id":"one","notes":[{"id":12,"resolvable":true,"body":"Please revise","position":{"new_path":"index.ts","new_line":1}}]}]`)
		case "/api/v4/projects/org/group/repo/merge_requests/31/discussions/one":
			var body struct{ Resolved bool }
			if r.Method != "PUT" || json.NewDecoder(r.Body).Decode(&body) != nil || !body.Resolved {
				t.Error("invalid resolve request")
			}
			fmt.Fprint(w, "{}")
		default:
			t.Errorf("unexpected request %s", r.URL)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	integrationHTTPClient = server.Client()
	ctx := context.Background()
	a := spaceAPI(t, nil)
	change := func(action, id, user string) string {
		result, err := a.hostedAccountsRoute(ctx, Request{Provider: "GitLab", Action: action, ID: id, Account: tracker.Account{Site: server.URL, Token: "secret-" + user}})
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(result)
		if strings.Contains(string(raw), "secret-") {
			t.Fatal("secret in response")
		}
		var saved struct{ ID string }
		if err := json.Unmarshal(raw, &saved); err != nil {
			t.Fatal(err)
		}
		return saved.ID
	}
	first := change("connect", "", "first")
	second := change("connect", "", "second")
	if first == second {
		t.Fatal("missing second account")
	}
	if change("connect", first, "first") != first {
		t.Fatal("a new token must keep the account")
	}
	if _, err := a.hostedAccountsRoute(ctx, Request{Provider: "GitLab", Action: "connect", ID: first, Account: tracker.Account{Site: server.URL, Token: "secret-second"}}); err == nil {
		t.Fatal("accepted the token of another user")
	}
	r := Request{Provider: "GitLab", SpaceID: "work", Action: "assigned", Account: tracker.Account{SiteID: first}}
	if _, err := a.hostedRoute(ctx, "hosted/inbox", r); err == nil {
		t.Fatal("accepted an account outside the space")
	}
	saveSpaces(t, a, model.Space{ID: "work", Name: "Work", Accounts: map[string]string{"GitLab": first}})
	result, err := a.hostedRoute(ctx, "hosted/inbox", r)
	if err != nil {
		t.Fatal(err)
	}
	rows := result.([]github.Task)
	if len(rows) != 1 || rows[0].Title != "first" || rows[0].Repo != "org/group/repo" || rows[0].OpenThreads == nil || *rows[0].OpenThreads != 1 {
		t.Fatalf("%+v", rows)
	}
	issues := r
	issues.Offset = 2
	issues.IssueFilter = github.IssueFilter{State: "closed", Label: "needs review"}
	result, err = a.hostedRoute(ctx, "hosted/inbox/issues", issues)
	if err != nil || len(result.([]github.Task)) != 1 || result.([]github.Task)[0].Kind != "Issue" {
		t.Fatal(result, err)
	}
	r.Offset = 31
	r.Name = rows[0].Repo
	result, err = a.hostedRoute(ctx, "hosted/inbox/detail", r)
	detail, ok := result.(gitlab.ReviewDetail)
	if err != nil || !ok || detail.Settings.Title != "first" || len(detail.Comments) != 1 || !detail.Approval.Allowed {
		t.Fatal(result, err)
	}
	r.ID = "one"
	r.Action = "resolve"
	if _, err = a.hostedRoute(ctx, "hosted/inbox/thread", r); err != nil {
		t.Fatal(err)
	}
	change("remove", first, "")
	settings, err := a.GetSettings()
	if err != nil || len(settings.Space("work").Accounts) != 0 {
		t.Fatal(settings.Spaces, err)
	}
}

func TestJiraServerAccountSelection(t *testing.T) {
	oldStore := tracker.DefaultSecretStore
	tracker.DefaultSecretStore = &memorySecretStore{}
	defer func() { tracker.DefaultSecretStore = oldStore }()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"key":%q,"displayName":"Viewer"}`, strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	}))
	defer server.Close()
	ctx := context.Background()
	a := &API{}
	for _, id := range []string{"alice", "bob"} {
		result, err := a.integrationsRoute(ctx, "integrations/jira/connect", Request{Account: tracker.Account{Site: server.URL, Token: id, AuthType: "server"}})
		if err != nil || !result.(JiraActionResult).OK {
			t.Fatal(result, err)
		}
	}
	snap := jiraStatusSnapshot(ctx)
	if len(snap.Sites) != 2 {
		t.Fatal(snap)
	}
	for i, id := range []string{"alice", "bob"} {
		clients, err := jiraClientsForSite(ctx, snap.Sites[i].ID)
		if err != nil || len(clients) != 1 || clients[0].account.AccountID != id {
			t.Fatal(err)
		}
	}
	if _, err := jiraClientsForSite(ctx, ""); err == nil {
		t.Fatal("a request without a site must not use another account")
	}
}

func TestGitHubInboxIssueFilters(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query().Get("q")
		if r.URL.Path != "/api/v3/search/issues" || q != `is:issue is:closed label:"needs review" assignee:"alex" involves:@me pagination` {
			t.Error(r.URL)
		}
		fmt.Fprint(w, `{"items":[{"number":7,"state":"closed","labels":[{"name":"needs review","color":"d73a4a"}],"html_url":"https://example.test/team/issues/issues/7"}]}`)
	}))
	defer server.Close()
	old := integrationHTTPClient
	integrationHTTPClient = server.Client()
	defer func() { integrationHTTPClient = old }()
	account := tracker.HostedAccount{Provider: "GitHub", ID: "one", Host: strings.TrimPrefix(server.URL, "https://"), Token: "example"}
	s := hostedAccounts{Accounts: []tracker.HostedAccount{account}}
	r := Request{Provider: "GitHub", SpaceID: "work", Account: tracker.Account{SiteID: "one"}, Action: "all", Search: "pagination", IssueFilter: github.IssueFilter{State: "closed", Assignee: "alex", Label: "needs review"}}
	result, err := spaceAPI(t, map[string]string{"GitHub": "one"}).inbox(context.Background(), s, "hosted/inbox/issues", r)
	if err != nil || len(result.([]github.Task)) != 1 || result.([]github.Task)[0].Repo != "team/issues" {
		t.Fatal(result, err)
	}
	issue := result.([]github.Task)[0]
	if len(issue.Labels) != 1 || issue.LabelColors[issue.Labels[0]] != "d73a4a" {
		t.Fatal(issue.Labels, issue.LabelColors)
	}
}
