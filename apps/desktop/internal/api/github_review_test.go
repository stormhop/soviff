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
	pullData string
	runData  string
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
		case path == "/api/graphql" && strings.Contains(text, "issue(number"):
			fmt.Fprint(w, `{"data":{"repository":{"issue":{"id":"I_1","author":{"login":"kim","avatar_url":"https://avatars.test/kim"},"reactionGroups":[{"content":"HEART","viewerHasReacted":true,"reactors":{"totalCount":3}},{"content":"EYES","reactors":{"totalCount":0}}],
				"comments":{"totalCount":101,"nodes":[{"id":"IC_1","body":"Same here","createdAt":"2026-12-02","author":{"login":"sam"},"reactionGroups":[{"content":"THUMBS_UP","reactors":{"totalCount":2}}]}]}}}}}`)
		case path == "/api/graphql" && strings.Contains(text, "mutation") && strings.Contains(text, "ROCKET"):
			fmt.Fprint(w, `{"data":{"addReaction":{"reactionGroups":[{"content":"ROCKET","viewerHasReacted":true,"reactors":{"totalCount":1}}]}}}`)
		case path == "/api/graphql" && strings.Contains(text, "mutation"):
			fmt.Fprint(w, `{"data":{}}`)
		case path == "/api/graphql" && strings.Contains(text, "PullHistory"):
			if !strings.Contains(text, `"comments":"c1"`) || !strings.Contains(text, `"withThreads":false`) {
				t.Error("unexpected cursor", text)
			}
			fmt.Fprintf(w, `{"data":{"repository":{"pullRequest":{"number":31,"headRefOid":%q,"comments":{"nodes":[{"id":"earlier","body":"First comment","createdAt":"2026-11-01"}]}}}}}`, f.sha)
		case path == "/api/graphql" && strings.Contains(text, "ThreadReplies"):
			fmt.Fprint(w, `{"data":{"node":{"id":"thread","comments":{"nodes":[{"id":"second","body":"Final answer","createdAt":"2026-12-03"}]}}}}`)
		case path == "/api/graphql" && f.pullData != "":
			fmt.Fprint(w, f.pullData)
		case path == "/api/graphql":
			review := "null"
			if f.approved {
				review = `{"fullDatabaseId":"77","state":"APPROVED"}`
			}
			fmt.Fprintf(w, `{"data":{"repository":{"viewerPermission":"WRITE","pullRequest":{"number":31,"title":"Fix search","body":"Why","url":"https://github.test/org/app/pull/31","state":"OPEN","headRefName":"fix","baseRefName":"main","headRefOid":%q,"viewerDidAuthor":%t,"viewerLatestReview":%s,"headRepository":{"nameWithOwner":"org/app"},"author":{"login":"kim","name":"Kim Novak"},"labels":{"nodes":[{"name":"bug","color":"d73a4a"}]},
				"latestReviews":{"nodes":[{"state":"APPROVED","author":{"login":"sam"}}]},"commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"FAILURE","contexts":{"nodes":[{"name":"unit","conclusion":"FAILURE","detailsUrl":"https://github.test/org/app/actions/runs/9/job/90"},{"context":"deploy","state":"SUCCESS","targetUrl":"https://ci.test/1"}]}}}}]},
				"comments":{"nodes":[{"id":"later","body":"Looks good","createdAt":"2026-12-03","author":{"login":"sam"}}]},"reviews":{"nodes":[{"id":"empty","body":""}]},
				"reviewThreads":{"nodes":[{"id":"open","path":"a.ts","line":3,"diffSide":"LEFT","comments":{"nodes":[{"id":"c1","body":"Rename","createdAt":"2026-12-01","author":{"login":"sam"}}]}},{"id":"done","isResolved":true,"resolvedBy":{"login":"kim"},"path":"b.ts","originalLine":5,"comments":{"nodes":[{"id":"c2","body":"Fixed","createdAt":"2026-12-02","author":{"login":"sam"}}]}}]}}}}}`, f.sha, f.author, review)
		case path == base+"actions/runs" && f.runData != "":
			fmt.Fprintf(w, `{"workflow_runs":[%s]}`, f.runData)
		case path == base+"actions/runs/10":
			fmt.Fprint(w, f.runData)
		case path == base+"actions/runs/10/approve":
			w.WriteHeader(http.StatusCreated)
		case path == base+"pulls/31/merge":
			fmt.Fprint(w, `{"merged":true,"sha":"abc"}`)
		case path == base+"pulls/31/files":
			fmt.Fprint(w, `[{"filename":"lib/main.ts","status":"modified","patch":"@@ -1 +1 @@\n-old\n+new"}]`)
		case path == base+"pulls/31/commits":
			fmt.Fprintf(w, `[{"sha":%q,"author":{"login":"kim"},"commit":{"message":"Fix tags","committer":{"date":"2026-12-01"}}}]`, f.sha)
		case path == base+"issues/31":
			fmt.Fprint(w, `{"title":"Test issue","body":"Story","html_url":"https://github.test/org/app/issues/31","state":"closed"}`)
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
			fmt.Fprint(w, `{"jobs":[{"id":90,"name":"unit","status":"completed","conclusion":"failure","steps":[{"name":"Run tests","status":"completed","conclusion":"failure"}]},{"id":91,"name":"release / build","status":"in_progress"}]}`)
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
	if !slices.Equal(ids, []string{"open", "done", "later"}) || review.Comments[0].Line != -3 || !review.Comments[1].Resolved || review.Comments[1].ResolvedBy != "kim" || review.Comments[1].Line != 5 || !review.Comments[2].Individual {
		t.Fatalf("%+v", review.Comments)
	}
	users := f.must("/users", func(r *Request) { r.Name, r.Offset, r.Search = "", 0, "" }).(gitlab.UserSearch)
	if len(users.Users) != 0 {
		t.Fatal("an empty search must not list all of GitHub")
	}
}

func TestGitHubReviewChanges(t *testing.T) {
	f := newGitHubFixture(t)
	f.must("/approval", func(r *Request) { r.Action, r.ExpectedSHA, r.Text = "approve", f.sha, "Checked the tests" })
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
		{"POST pulls/31/reviews", `"event":"APPROVE"`, f.sha, "Checked the tests"},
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
	if _, err := f.call("/approval", func(r *Request) { r.Action, r.ExpectedSHA, r.Text = "approve", f.sha, "Checked the tests" }); err == nil || len(f.writes) != count {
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
	if len(jobs) != 2 || jobs[0].Stage != "CI" || len(jobs[0].Steps) != 1 || jobs[0].Steps[0].Status != "failed" || jobs[1].Stage != "release" || jobs[1].Name != "build" || jobs[1].Status != "running" {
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

func TestGitHubReviewWorkflow(t *testing.T) {
	f := newGitHubFixture(t)
	f.pullData = fmt.Sprintf(`{"data":{"repository":{"viewerPermission":"WRITE","squashMergeAllowed":true,"rebaseMergeAllowed":true,"viewerDefaultMergeMethod":"SQUASH","pullRequest":{
		"id":"PR_1","number":31,"state":"OPEN","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","reviewDecision":"APPROVED",
		"viewerCanClose":true,"viewerCanUpdate":true,"viewerCanAssign":true,"viewerCanLabel":true,
		"baseRefName":"main","headRefName":"fix","headRefOid":%q,"headRepository":{"nameWithOwner":"fork/app"},"isCrossRepository":true,
		"baseRef":{"branchProtectionRule":{"requiredStatusCheckContexts":["tests","browser"]}},
		"commits":{"totalCount":2,"nodes":[{"commit":{"statusCheckRollup":{"state":"SUCCESS","contexts":{"nodes":[{"name":"tests","isRequired":true,"conclusion":"SUCCESS","detailsUrl":"https://github.test/org/app/actions/runs/10/job/1"}]}}}}]},
		"timelineItems":{"nodes":[{"__typename":"ReadyForReviewEvent","actor":{"login":"kim"},"createdAt":"2026-12-01"}]},
		"reviews":{"nodes":[{"id":"bot","author":{"__typename":"Bot","login":"coderabbitai"},"state":"COMMENTED","body":"Review comments","url":"https://github.test/org/app/pull/31#pullrequestreview-1"}]},
		"reviewThreads":{"nodes":[{"id":"thread","isOutdated":true,"path":"lib/main.ts","line":3,"viewerCanResolve":true,"comments":{"nodes":[{"id":"msg","author":{"login":"kim"},"body":"Please check","url":"https://github.test/org/app/pull/31#discussion_r123"}]}}]}
	}}}}`, f.sha)
	f.runData = fmt.Sprintf(`{"id":10,"name":"Build","status":"completed","conclusion":"action_required","head_branch":"fix","head_sha":%q,"event":"pull_request","head_repository":{"full_name":"fork/app"},"pull_requests":[{"number":31}]}`, f.sha)
	detail := f.must("/detail", nil).(github.Review)
	if meta := detail.Pull; !meta.CanMerge || meta.DefaultMethod != "squash" || len(meta.Events) != 1 || meta.Commits != 2 || len(meta.Checks) != 2 || !meta.Checks[0].Required || meta.Checks[1].Status != "expected" || !detail.Comments[0].Messages[0].Bot || !detail.Comments[1].Outdated {
		t.Fatal(meta, detail.Comments)
	}
	if files := f.must("/diff", nil).([]reviewFile); len(files) != 1 || files[0].Path != "lib/main.ts" || !strings.Contains(files[0].Patch, "+new") {
		t.Fatal(files)
	}
	if commits := f.must("/commits", nil).(map[string]any)["commits"].([]reviewCommit); len(commits) != 1 || commits[0].Author != "kim" || commits[0].SHA != f.sha {
		t.Fatal(commits)
	}
	if issue := f.must("/issue", nil).(github.Task); issue.ID != "#31" || issue.Body != "Story" || issue.Kind != "Issue" {
		t.Fatal(issue)
	}
	pipeline := f.must("/pipelines", nil).(gitlab.PipelinePage).Pipelines[0]
	if !pipeline.NeedsApproval || !pipeline.CanApprove || pipeline.CanRetry {
		t.Fatal(pipeline)
	}
	write := func(r *Request) { r.ExpectedSHA, r.TargetBranch, r.Action, r.PipelineID = f.sha, "main", "squash", 10 }
	reject := func(op string, modify func(*Request)) {
		t.Helper()
		count := len(f.writes)
		if _, err := f.call(op, func(r *Request) { write(r); modify(r) }); err == nil || len(f.writes) != count {
			t.Fatal("unexpected write", op, f.writes, err)
		}
	}
	for _, op := range []string{"/pipeline/approve", "/merge"} {
		reject(op, func(r *Request) { r.ExpectedSHA = "stale" })
		reject(op, func(r *Request) { r.TargetBranch = "release" })
		reject(op, func(r *Request) { r.SpaceID = "other" })
		reject(op, func(r *Request) { r.Account.SiteID = "other" })
		original := f.pullData
		f.pullData = strings.Replace(original, `"WRITE"`, `"READ"`, 1)
		reject(op, func(r *Request) {})
		f.pullData = original
	}
	for _, part := range [][2]string{{"action_required", "success"}, {"fork/app", "different/app"}, {"pull_request\"", "push\""}, {"\"number\":31", "\"number\":99"}} {
		original := f.runData
		f.runData = strings.Replace(original, part[0], part[1], 1)
		reject("/pipeline/approve", func(r *Request) {})
		f.runData = original
	}
	reject("/merge", func(r *Request) { r.Action = "merge" })
	f.pullData = strings.Replace(f.pullData, `"CLEAN"`, `"BLOCKED"`, 1)
	reject("/merge", func(r *Request) {})
	f.must("/pipeline/approve", write)
	f.pullData = strings.Replace(f.pullData, `"BLOCKED"`, `"CLEAN"`, 1)
	f.must("/pull", func(r *Request) {
		write(r)
		r.Action, r.Text, r.Path, r.ReviewLine = "inline", "Check this", "lib/main.ts", -3
	})
	f.must("/pull", func(r *Request) { write(r); r.Action, r.Text = "changes", "Please fix" })
	f.must("/pull", func(r *Request) { write(r); r.Action, r.Text, r.ID = "react", "EYES", "msg" })
	f.must("/merge", write)
	if len(f.writes) != 5 || !strings.HasPrefix(f.writes[0], "POST actions/runs/10/approve") || !strings.Contains(f.writes[1], `"side":"LEFT"`) || !strings.Contains(f.writes[2], "REQUEST_CHANGES") || !strings.Contains(f.writes[3], "addReaction") || !strings.Contains(f.writes[4], `"merge_method":"squash"`) || !strings.Contains(f.writes[4], f.sha) {
		t.Fatal(f.writes)
	}
}

func TestGitHubLoadsEarlierCommentsAndLaterReplies(t *testing.T) {
	f := newGitHubFixture(t)
	f.pullData = fmt.Sprintf(`{"data":{"repository":{"viewerPermission":"READ","pullRequest":{
		"number":31,"headRefOid":%q,
		"comments":{"totalCount":2,"pageInfo":{"hasPreviousPage":true,"startCursor":"c1"},"nodes":[{"id":"recent","body":"Current comment","createdAt":"2026-12-01"}]},
		"reviewThreads":{"nodes":[{"id":"thread","path":"lib/main.ts","line":3,"comments":{"totalCount":2,"pageInfo":{"hasNextPage":true,"endCursor":"r1"},"nodes":[{"id":"first","body":"Question","createdAt":"2026-12-02"}]}}]}
	}}}}`, f.sha)
	preview := f.must("/detail", nil).(github.Review)
	if !preview.Pull.Truncated || len(preview.Comments) != 2 {
		t.Fatal(preview.Comments)
	}
	full := f.must("/detail", func(r *Request) { r.FullDiscussion = true }).(github.Review)
	if full.Pull.Truncated || len(full.Comments) != 3 || full.Comments[0].ID != "earlier" || len(full.Comments[2].Messages) != 2 || full.Comments[2].Messages[1].Body != "Final answer" || len(f.writes) != 0 {
		t.Fatal(full.Comments, f.writes)
	}
}

func TestIssueFiltersScopeAndOrder(t *testing.T) {
	f := newGitHubFixture(t)
	f.must("/issues", func(r *Request) {
		r.Action = "all"
		r.IssueFilter = github.IssueFilter{State: "closed", Author: "kim", Label: "bug, ui", Milestone: "3", OrderBy: "created_at", Sort: "desc"}
	})
	want := `is:issue is:closed label:"bug" label:"ui" author:"kim" milestone:"3" repo:org/app|created|desc`
	if len(f.queries) != 1 || f.queries[0] != want {
		t.Fatal(f.queries)
	}
	f.must("/issue/comment", func(r *Request) { r.Text = "Following up" })
	if len(f.writes) != 1 || !strings.Contains(f.writes[0], "POST issues/31/comments") {
		t.Fatal(f.writes)
	}
}

func TestGitHubIssueReactions(t *testing.T) {
	f := newGitHubFixture(t)
	got := f.must("/issue/discussion", nil).(github.IssueDiscussion)
	if !got.Partial || len(got.Reactions) != 1 || got.Reactions[0].Name != "HEART" || got.Reactions[0].Count != 3 || !got.Reactions[0].Mine {
		t.Fatal(got)
	}
	if len(got.Comments) != 1 || got.Comments[0].Author != "sam" || (*got.Comments[0].Reactions)[0].Count != 2 || got.Participants["kim"].AvatarURL == "" {
		t.Fatal(got.Comments, got.Participants)
	}
	for _, id := range []string{"", "IC_1"} {
		f.writes = nil
		list := f.must("/issue/react", func(r *Request) { r.Action, r.ID, r.Text = "add", id, "ROCKET" }).([]github.ItemReaction)
		want := "I_1"
		if id != "" {
			want = id
		}
		if len(list) != 1 || !list[0].Mine || len(f.writes) != 1 || !strings.Contains(f.writes[0], `"`+want+`"`) {
			t.Fatal(list, f.writes)
		}
	}
	f.writes = nil
	for _, change := range [][3]string{{"add", "IC_other", "ROCKET"}, {"add", "", "SKULL"}, {"flip", "", "ROCKET"}} {
		if _, err := f.call("/issue/react", func(r *Request) { r.Action, r.ID, r.Text = change[0], change[1], change[2] }); err == nil || len(f.writes) > 0 {
			t.Fatal("accepted", change, f.writes)
		}
	}
}
