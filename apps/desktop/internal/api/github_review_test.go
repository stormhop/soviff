package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

type githubFixture struct {
	t        *testing.T
	a        *API
	sha      string
	approved bool
	author   bool
	queries  []string
	writes   []string
}

func newGitHubFixture(t *testing.T) *githubFixture {
	t.Helper()
	useSecrets(t, nil)
	f := &githubFixture{t: t, sha: strings.Repeat("a", 40)}
	logs := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			t.Error("the token reached the log storage")
		}
		fmt.Fprint(w, "FAIL search_test")
	}))
	t.Cleanup(logs.Close)
	run := func(id int, branch, conclusion string) string {
		return fmt.Sprintf(`{"id":%d,"name":"CI","status":"completed","conclusion":%q,"head_sha":%q,"head_branch":%q,"head_repository":{"full_name":"org/app"},"actor":{"login":"kim"},"run_started_at":"2026-12-01T10:00:00Z","updated_at":"2026-12-01T10:01:30Z"}`, id, conclusion, f.sha, branch)
	}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		text := string(body)
		if r.Header.Get("Authorization") != "Bearer secret" {
			t.Error("missing token")
		}
		if r.Method != "GET" && (!strings.HasSuffix(r.URL.Path, "/graphql") || strings.Contains(text, "mutation")) {
			f.writes = append(f.writes, r.Method+" "+strings.TrimPrefix(r.URL.EscapedPath(), "/api/v3/repos/org/app/")+" "+text)
		}
		const base = "/api/v3/repos/org/app/"
		switch path := r.URL.Path; {
		case path == "/api/v3/search/issues":
			f.queries = append(f.queries, r.URL.Query().Get("q")+"|"+r.URL.Query().Get("sort")+"|"+r.URL.Query().Get("order"))
			fmt.Fprint(w, `{"items":[{"number":31,"title":"Fix search","state":"closed","draft":false,"comments":4,"pull_request":{"merged_at":"2026-12-02"},"user":{"login":"kim","avatar_url":"https://avatars.test/kim"},"html_url":"https://github.test/org/app/pull/31"}]}`)
		case path == "/api/graphql" && strings.Contains(text, "InboxSummary"):
			fmt.Fprint(w, `{"data":{"r0":{"item":{"headRefName":"fix","baseRefName":"main","mergeable":"CONFLICTING","reviewRequests":{"nodes":[{"requestedReviewer":{"slug":"core"}}]},"latestReviews":{"nodes":[{"author":{"login":"sam"}},{"author":{"login":"kim"}}]},"commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"FAILURE"}}}]},"threads":{"nodes":[{"isResolved":false}]}}}}}`)
		case path == "/api/graphql" && strings.Contains(text, "mutation"):
			fmt.Fprint(w, `{"data":{}}`)
		case path == "/api/graphql":
			review := "null"
			if f.approved {
				review = `{"fullDatabaseId":"77","state":"APPROVED"}`
			}
			fmt.Fprintf(w, `{"data":{"repository":{"viewerPermission":"WRITE","pullRequest":{"number":31,"title":"Fix search","body":"Why","url":"https://github.test/org/app/pull/31","state":"OPEN","headRefName":"fix","baseRefName":"main","headRefOid":%q,"viewerDidAuthor":%t,"viewerLatestReview":%s,"headRepository":{"nameWithOwner":"org/app"},"author":{"login":"kim","name":"Kim Novak"},"labels":{"nodes":[{"name":"bug","color":"d73a4a"}]},
				"latestReviews":{"nodes":[{"state":"APPROVED","author":{"login":"sam"}}]},"commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"FAILURE","contexts":{"nodes":[{"name":"unit","conclusion":"FAILURE","detailsUrl":"https://github.test/org/app/actions/runs/9/job/90"},{"context":"deploy","state":"SUCCESS","targetUrl":"https://ci.test/1"}]}}}}]},
				"comments":{"nodes":[{"id":"later","body":"Looks good","createdAt":"2026-12-03","author":{"login":"sam"}}]},"reviews":{"nodes":[{"id":"empty","body":""}]},
				"reviewThreads":{"nodes":[{"id":"open","path":"a.ts","line":3,"diffSide":"LEFT","comments":{"nodes":[{"id":"c1","body":"Rename","createdAt":"2026-12-01","author":{"login":"sam"}}]}},{"id":"done","isResolved":true,"path":"b.ts","originalLine":5,"comments":{"nodes":[{"id":"c2","body":"Fixed","createdAt":"2026-12-02","author":{"login":"sam"}}]}}]}}}}}`, f.sha, f.author, review)
		case path == base+"actions/runs":
			if r.URL.Query().Get("branch") != "fix" {
				t.Error(r.URL)
			}
			fmt.Fprintf(w, `{"workflow_runs":[%s,%s]}`, run(9, "fix", "failure"), strings.Replace(run(8, "fix", "success"), "org/app", "fork/app", 1))
		case path == base+"actions/runs/9":
			fmt.Fprint(w, run(9, "fix", "failure"))
		case path == base+"actions/runs/7":
			fmt.Fprint(w, run(7, "other", "failure"))
		case path == base+"actions/runs/9/jobs":
			fmt.Fprint(w, `{"jobs":[{"id":90,"name":"unit","status":"completed","conclusion":"failure"},{"id":91,"name":"release / build","status":"in_progress"}]}`)
		case path == base+"actions/jobs/90":
			fmt.Fprint(w, `{"run_id":9,"status":"completed"}`)
		case path == base+"actions/jobs/55":
			fmt.Fprint(w, `{"run_id":4,"status":"completed"}`)
		case path == base+"actions/jobs/90/logs":
			http.Redirect(w, r, logs.URL+"/blob", http.StatusFound)
		case path == base+"labels":
			fmt.Fprint(w, `[{"name":"bug","color":"d73a4a"},{"name":"search","color":"277ad4"}]`)
		case path == base+"assignees":
			fmt.Fprint(w, `[{"login":"Kim"},{"login":"sam"}]`)
		case strings.HasPrefix(path, base+"issues/31/labels"):
			fmt.Fprint(w, `[{"name":"search"}]`)
		case r.Method != "GET":
			fmt.Fprint(w, `{}`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	integrationHTTPClient = server.Client()
	raw, _ := json.Marshal(hostedAccounts{Accounts: []tracker.HostedAccount{{ID: "me", Provider: "GitHub", Host: strings.TrimPrefix(server.URL, "https://"), Token: "secret"}}})
	if err := tracker.DefaultSecretStore.Save(t.Context(), hostedService, "Soviff", string(raw)); err != nil {
		t.Fatal(err)
	}
	f.a = spaceAPI(t, map[string]string{"GitHub": "me"})
	return f
}

func (f *githubFixture) call(route string, change func(*Request)) (any, error) {
	r := Request{Provider: "GitHub", SpaceID: "work", Account: tracker.Account{SiteID: "me"}, Name: "org/app", Offset: 31}
	if change != nil {
		change(&r)
	}
	return f.a.hostedRoute(f.t.Context(), "hosted/inbox"+route, r)
}

func (f *githubFixture) must(route string, change func(*Request)) any {
	f.t.Helper()
	value, err := f.call(route, change)
	if err != nil {
		f.t.Fatal(route, err)
	}
	return value
}

func TestGitHubPullRequestQueue(t *testing.T) {
	f := newGitHubFixture(t)
	draft := false
	queue := func(change func(*Request)) []github.Task {
		return f.must("", func(r *Request) { r.Name, r.Offset = "", 1; change(r) }).([]github.Task)
	}
	rows := queue(func(r *Request) {
		r.Action, r.Search = "review", "slow query"
		r.MergeRequestFilter = gitlab.MergeRequestFilter{State: "merged", Author: "@kim", Labels: "bug, needs review", TargetBranch: "main", Draft: &draft, OrderBy: "created_at", Sort: "desc"}
	})
	queue(func(r *Request) { r.Action, r.MergeRequestFilter.State = "all", "closed" })
	queue(func(r *Request) {
		r.Action, r.MergeRequestFilter = "all", gitlab.MergeRequestFilter{State: "all", Assignee: "sam", Sort: "asc"}
	})
	want := []string{
		`is:pr is:merged draft:false author:"kim" label:"bug" label:"needs review" base:"main" review-requested:@me slow query|created|desc`,
		`is:pr is:closed is:unmerged involves:@me|updated|desc`,
		`is:pr assignee:"sam"|updated|asc`,
	}
	if !slices.Equal(f.queries, want) {
		t.Fatalf("%q", f.queries)
	}
	row := rows[0]
	if row.State != "merged" || row.Branch != "fix" || row.TargetBranch != "main" || !row.Conflicts || row.Checks != "FAILURE" || *row.NotesCount != 4 || *row.OpenThreads != 1 || row.Participants["kim"].AvatarURL == "" {
		t.Fatalf("%+v", row)
	}
	if !slices.Equal(row.Reviewers, []string{"core", "sam"}) {
		t.Fatal(row.Reviewers)
	}
	if _, err := f.call("", func(r *Request) { r.MergeRequestFilter.State = "broken" }); err == nil {
		t.Fatal("accepted an unknown state")
	}
}

func TestGitHubReviewDetails(t *testing.T) {
	f := newGitHubFixture(t)
	review := f.must("/detail", nil).(github.Review)
	if review.Approvals != 1 || !review.Approval.Allowed || review.Approval.Approved || review.Item.Author != "kim" || review.Item.LabelColors["bug"] != "d73a4a" || review.Item.Checks != "FAILURE" {
		t.Fatalf("%+v %+v", review, review.Item)
	}
	if len(review.Checks) != 1 || review.Checks[0].Name != "deploy" || review.Checks[0].Status != "success" {
		t.Fatalf("checks outside Actions: %+v", review.Checks)
	}
	ids := []string{}
	for _, comment := range review.Comments {
		ids = append(ids, comment.ID)
	}
	if !slices.Equal(ids, []string{"open", "done", "later"}) || review.Comments[0].Line != -3 || !review.Comments[1].Resolved || review.Comments[1].Line != 5 || !review.Comments[2].Individual {
		t.Fatalf("%+v", review.Comments)
	}
	users := f.must("/users", func(r *Request) { r.Name, r.Offset, r.Search = "", 0, "" }).(gitlab.UserSearch)
	if len(users.Users) != 0 {
		t.Fatal("an empty search must not list all of GitHub")
	}
}

func TestGitHubReviewChanges(t *testing.T) {
	f := newGitHubFixture(t)
	f.must("/approval", func(r *Request) { r.Action, r.ExpectedSHA = "approve", f.sha })
	f.approved = true
	f.must("/approval", func(r *Request) { r.Action, r.ExpectedSHA = "unapprove", f.sha })
	f.must("/thread", func(r *Request) { r.Action, r.Text = "comment", " Thanks " })
	f.must("/thread", func(r *Request) { r.Action, r.ID = "reopen", "done" })
	labels := f.must("/labels/update", func(r *Request) {
		r.LabelChanges = gitlab.LabelChanges{Add: []string{"search"}, Remove: []string{"needs review/now"}}
	})
	if !reflect.DeepEqual(labels, map[string][]string{"labels": {"search"}}) {
		t.Fatal(labels)
	}
	for i, want := range [][]string{
		{"POST pulls/31/reviews", `"event":"APPROVE"`, f.sha},
		{"PUT pulls/31/reviews/77/dismissals", "DISMISS"},
		{"POST issues/31/comments", `"Thanks"`},
		{"unresolveReviewThread"},
		{"POST issues/31/labels", `["search"]`},
		{"DELETE issues/31/labels/needs%20review%2Fnow"},
	} {
		if i >= len(f.writes) {
			t.Fatal("missing write", want)
		}
		for _, part := range want {
			if !strings.Contains(f.writes[i], part) {
				t.Fatalf("%q does not contain %q", f.writes[i], part)
			}
		}
	}
	count := len(f.writes)
	if _, err := f.call("/approval", func(r *Request) { r.Action, r.ExpectedSHA = "unapprove", "old" }); err == nil {
		t.Fatal("accepted a stale revision")
	}
	f.author, f.approved = true, false
	if _, err := f.call("/approval", func(r *Request) { r.Action, r.ExpectedSHA = "approve", f.sha }); err == nil || len(f.writes) != count {
		t.Fatal("authors cannot approve their own pull request", err)
	}
}

func TestGitHubWorkflowRuns(t *testing.T) {
	f := newGitHubFixture(t)
	page := f.must("/pipelines", nil).(gitlab.PipelinePage)
	if len(page.Pipelines) != 1 || page.CanRun || page.Pipelines[0].Name != "CI" || page.Pipelines[0].Status != "failed" || !page.Pipelines[0].CanRetry || *page.Pipelines[0].Duration != 90 {
		t.Fatalf("%+v", page)
	}
	pick := func(run, job int64) func(*Request) {
		return func(r *Request) { r.PipelineID, r.JobID, r.ExpectedSHA = run, job, f.sha }
	}
	jobs := f.must("/pipeline/jobs", pick(9, 0)).(gitlab.JobPage).Jobs
	if len(jobs) != 2 || jobs[0].Stage != "CI" || jobs[1].Stage != "release" || jobs[1].Name != "build" || jobs[1].Status != "running" {
		t.Fatalf("%+v", jobs)
	}
	if log := f.must("/pipeline/log", pick(9, 90)).(map[string]any); log["text"] != "FAIL search_test" {
		t.Fatal(log)
	}
	if run := f.must("/pipeline/retry", pick(9, 0)).(gitlab.Pipeline); run.Status != "pending" || len(f.writes) != 1 || !strings.HasPrefix(f.writes[0], "POST actions/runs/9/rerun-failed-jobs") {
		t.Fatal(run, f.writes)
	}
	for name, change := range map[string]func(*Request){"/pipeline/retry": pick(7, 0), "/pipeline/log": pick(9, 55), "/pipeline/create": pick(9, 0)} {
		if _, err := f.call(name, change); err == nil {
			t.Fatal(name, "accepted a run of another branch")
		}
	}
	if len(f.writes) != 1 {
		t.Fatal(f.writes)
	}
}
