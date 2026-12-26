package gitlab

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func reviewServer(t *testing.T, handler http.HandlerFunc) context.Context {
	t.Helper()
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Private-Token") != "fake-review-token" {
			t.Error("wrong GitLab account")
		}
		handler(w, r)
	}))
	t.Cleanup(server.Close)
	return tracker.WithHosted(context.Background(), tracker.HostedAccount{
		ID: "test", Provider: "GitLab", Login: "test", Host: strings.TrimPrefix(server.URL, "https://"),
		Token: "fake-review-token", HTTP: server.Client(),
	})
}

func TestMergeRequestInboxFiltersAndParticipants(t *testing.T) {
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		expected := url.Values{
			"scope": {"all"}, "state": {"merged"}, "order_by": {"title"}, "sort": {"asc"},
			"page": {"3"}, "per_page": {"30"}, "author_username": {"alex"}, "assignee_username[]": {"maria"},
			"reviewer_username": {"sam"}, "labels": {"red,backend"}, "milestone": {"Sprint 4"},
			"source_branch": {"cloud/issue-12"}, "target_branch": {"release/18.0"},
			"with_labels_details": {"true"}, "draft": {"false"}, "search": {"проверка & test"},
		}
		if r.URL.EscapedPath() != "/api/v4/projects/org%2Fgroup%2Fservice/merge_requests" || r.Method != "GET" || !reflect.DeepEqual(r.URL.Query(), expected) {
			t.Errorf("wrong MR query: %s %s", r.Method, r.URL)
		}
		fmt.Fprint(w, `[{"iid":19,"title":"Title","labels":["red",{"name":"backend","color":"#3f7de1"}],"state":"merged","draft":false,"author":{"name":"Alex","username":"alex","avatar_url":"https://gitlab.example.test/a.jpg"},"web_url":"https://gitlab.example.test/org/group/service/-/merge_requests/19","source_branch":"cloud/issue-12","target_branch":"release/18.0","user_notes_count":3,"has_conflicts":false,"milestone":{"title":"Sprint 4"},"head_pipeline":{"id":991,"status":"success"},"assignees":[{"username":"maria","name":"Maria A."}],"reviewers":[{"username":"sam","name":"Sam X."}]}]`)
	})
	draft := false
	rows, err := MergeRequests(ctx, "org/group/service", "all", "проверка & test", 3, MergeRequestFilter{
		State: "merged", OrderBy: "title", Sort: "asc", Author: "@alex", Assignee: "maria", Reviewer: "sam", Labels: "red,backend",
		Draft: &draft, Milestone: "Sprint 4", SourceBranch: "cloud/issue-12", TargetBranch: "release/18.0",
	})
	if err != nil || len(rows) != 1 {
		t.Fatalf("rows: %v, %v", rows, err)
	}
	row := rows[0]
	if row.State != "merged" || row.Repo != "org/group/service" || row.ID != "!19" || row.Participants["sam"].Name != "Sam X." || row.Participants["alex"].AvatarURL == "" ||
		!reflect.DeepEqual(row.Labels, []string{"red", "backend"}) || row.LabelColors["backend"] != "3f7de1" ||
		row.TargetBranch != "release/18.0" || row.PipelineID != 991 || row.NotesCount == nil || *row.NotesCount != 3 || row.Milestone != "Sprint 4" ||
		!reflect.DeepEqual(row.Reviewers, []string{"sam"}) || !reflect.DeepEqual(row.Assignees, []string{"maria"}) {
		t.Fatalf("incomplete MR: %+v", row)
	}
}

func TestMergeRequestFilterGuard(t *testing.T) {
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("unexpected GitLab request: %s", r.URL)
		http.Error(w, "unexpected", 400)
	})
	for _, test := range []struct {
		role   string
		filter MergeRequestFilter
	}{
		{"all", MergeRequestFilter{State: "unknown"}},
		{"all", MergeRequestFilter{OrderBy: "unrecognized"}},
		{"all", MergeRequestFilter{Sort: "up"}},
		{"author", MergeRequestFilter{Author: "sam"}},
		{"assigned", MergeRequestFilter{Assignee: "maria"}},
		{"review", MergeRequestFilter{Reviewer: "alex"}},
	} {
		if _, err := MergeRequests(ctx, "", test.role, "", 1, test.filter); err == nil {
			t.Errorf("accepted %+v", test)
		}
	}
}

func TestMergeRequestDraftFilterFallsBackForLegacyServers(t *testing.T) {
	tests := []struct {
		name  string
		draft bool
		mode  string
	}{
		{"old server rejects draft", true, "reject"},
		{"old server ignores draft", false, "ignore"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			requests := 0
			ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
				requests++
				query := r.URL.Query()
				if requests == 1 {
					if query.Get("draft") != strconv.FormatBool(test.draft) || query.Has("wip") {
						t.Errorf("first request did not use draft: %v", query)
					}
					if test.mode == "reject" {
						http.Error(w, "unknown parameter: draft", http.StatusBadRequest)
						return
					}
					if test.mode == "ignore" {
						_ = json.NewEncoder(w).Encode([]map[string]any{{"iid": 21, "state": "opened", "draft": true, "references": map[string]string{"full": "org/repo!21"}}})
						return
					}
				}
				wantWIP := "no"
				response := []map[string]any{{"iid": 21, "state": "opened", "draft": false, "references": map[string]string{"full": "org/repo!21"}}}
				if test.draft {
					wantWIP = "yes"
					response = []map[string]any{
						{"iid": 22, "state": "opened", "work_in_progress": true, "references": map[string]string{"full": "org/repo!22"}},
						{"iid": 23, "state": "opened", "draft": false, "references": map[string]string{"full": "org/repo!23"}},
					}
				} else {
					response = append(response, map[string]any{"iid": 22, "state": "opened", "draft": true, "references": map[string]string{"full": "org/repo!22"}})
				}
				if query.Get("wip") != wantWIP || query.Has("draft") {
					t.Errorf("fallback did not use wip=%s: %v", wantWIP, query)
				}
				_ = json.NewEncoder(w).Encode(response)
			})
			rows, err := MergeRequests(ctx, "org/repo", "all", "", 1, MergeRequestFilter{State: "opened", Draft: &test.draft})
			if err != nil || len(rows) != 1 || requests != 2 {
				t.Fatalf("rows=%+v requests=%d error=%v", rows, requests, err)
			}
			if test.draft && rows[0].State != "Draft" {
				t.Fatalf("legacy draft state was not preserved: %+v", rows[0])
			}
		})
	}
}

func TestMergeRequestDraftDoesNotFallbackOnUnrelatedErrors(t *testing.T) {
	requests := 0
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		requests++
		http.Error(w, "Forbidden", http.StatusForbidden)
	})
	draft := true
	if _, err := MergeRequests(ctx, "org/repo", "all", "", 1, MergeRequestFilter{State: "opened", Draft: &draft}); err == nil || requests != 1 {
		t.Fatalf("unrelated access failure triggered a fallback: requests=%d error=%v", requests, err)
	}
}

func TestGitLabActivityIncludesResolvedAndIndividualNotes(t *testing.T) {
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v4/projects/test/app/merge_requests/12/discussions" || r.URL.Query().Get("per_page") != "100" {
			t.Error(r.URL)
		}
		fmt.Fprint(w, `[
          {"id":"general","individual_note":true,"notes":[{"id":11,"body":"Hello","author":{"username":"m","name":"Maria","avatar_url":"https://gitlab.example.test/a.jpg"}}]},
          {"id":"system","notes":[{"system":true,"body":"Auto note"}]},
          {"id":"done","notes":[{"id":12,"resolved":true,"resolvable":true,"body":"Resolved","position":{"old_path":"table.js","old_line":44},"author":{"username":"n"}}]},
          {"id":"open","notes":[{"id":13,"resolvable":true,"body":"Open","author":{"username":"q"}},{"id":14,"system":true,"body":"System"}]}
        ]`)
	})
	review := github.Review{Number: 12}
	if err := InboxDiscussions(ctx, "test/app", &review); err != nil {
		t.Fatal(err)
	}
	notes := review.Comments
	if len(notes) != 3 || !notes[0].Individual || notes[0].Messages[0].Name != "Maria" || notes[0].Messages[0].AvatarURL == "" ||
		!notes[1].Resolved || notes[1].Line != -44 || notes[1].Path != "table.js" || notes[2].Resolved || notes[2].Individual || len(notes[2].Messages) != 1 {
		t.Fatal(notes)
	}
	active := github.Review{Number: 12}
	if err := Details(ctx, "", "test/app", &active, ""); err != nil || len(active.Comments) != 1 || active.Comments[0].ID != "open" {
		t.Fatal(active, err)
	}
}

func TestGitLabCommentAndDiscussionOperations(t *testing.T) {
	const base = "/api/v4/projects/group/sub/repo/merge_requests/18/"
	const body = "**Reply**\n@name = /body"
	for _, c := range []struct {
		action, id, method, endpoint string
		data                         map[string]any
	}{
		{"comment", "", "POST", "notes", map[string]any{"body": body}},
		{"discuss", "", "POST", "discussions", map[string]any{"body": body}},
		{"reply", "d-123", "POST", "discussions/d-123/notes", map[string]any{"body": body}},
		{"resolve", "d-123", "PUT", "discussions/d-123", map[string]any{"resolved": true}},
		{"reopen", "d-123", "PUT", "discussions/d-123", map[string]any{"resolved": false}},
	} {
		t.Run(c.action, func(t *testing.T) {
			ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
				var data map[string]any
				if r.URL.Path != base+c.endpoint || r.Method != c.method || json.NewDecoder(r.Body).Decode(&data) != nil || !reflect.DeepEqual(data, c.data) {
					t.Errorf("%s %s payload=%v", r.Method, r.URL, data)
				}
				fmt.Fprint(w, "{}")
			})
			if err := Thread(ctx, "", "group/sub/repo", 18, c.id, c.action, body); err != nil {
				t.Fatal(err)
			}
		})
	}
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) { t.Error("invalid action was sent") })
	for _, action := range []string{"comment", "discuss", "reply", "resolve", "reopen"} {
		if err := Thread(ctx, "", "group/sub/repo", 18, "", action, "  "); err == nil {
			t.Error(action)
		}
	}
}

func TestMergeRequestNumberSearch(t *testing.T) {
	for _, test := range []struct{ repo, input, iid, search string }{
		{"group/project", "!42", "42", ""},
		{"group/project", "!42 tests", "", "!42 tests"},
		{"group/project", "!0", "", "!0"},
		{"group/project", "42", "", "42"},
		{"", "!42", "", "!42"},
	} {
		ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query()
			if q.Get("iids[]") != test.iid || q.Get("search") != test.search {
				t.Errorf("search %q in %q: %v", test.input, test.repo, q)
			}
			fmt.Fprint(w, "[]")
		})
		if _, err := MergeRequests(ctx, test.repo, "all", test.input, 1, MergeRequestFilter{}); err != nil {
			t.Fatal(err)
		}
	}
}

func TestGitLabIssueFiltersKeepTheirExistingParameters(t *testing.T) {
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if r.URL.Path != "/api/v4/projects/org/repo/issues" || q.Get("assignee_username") != "maria" ||
			q.Has("assignee_username[]") || q.Has("draft") || q.Has("with_labels_details") {
			t.Errorf("MR-only filter changed issue query: %s", r.URL)
		}
		_ = json.NewEncoder(w).Encode([]map[string]any{{"iid": 23, "title": "Issue", "state": "opened", "labels": []string{"frontend"}, "references": map[string]string{"full": "org/repo#23"}}})
	})
	rows, err := Inbox(ctx, "org/repo", "all", "", 1, true, github.IssueFilter{State: "open", Assignee: "maria"})
	if err != nil || len(rows) != 1 || rows[0].ID != "#23" || rows[0].Kind != "Issue" {
		t.Fatalf("issue query changed: %+v %v", rows, err)
	}
}
