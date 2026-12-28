package api

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestGitLabReviewerQueueSharesIdentityAcrossRepositories(t *testing.T) {
	var userCalls atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Private-Token") != "fixture" {
			t.Error("account missing")
		}
		if r.URL.Path == "/api/v4/user" {
			userCalls.Add(1)
			fmt.Fprint(w, `{"id":18}`)
			return
		}
		if r.URL.Query().Get("reviewer_id") != "18" || r.URL.Query().Get("state") != "opened" ||
			r.URL.Query().Get("labels") != "scope,ui" || r.URL.Query().Get("page") != "1" || r.URL.Query().Get("per_page") != "30" {
			t.Errorf("incorrect merge request filter %s", r.URL)
		}
		name := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/v4/projects/"), "/merge_requests")
		fmt.Fprintf(w, `[{"iid":44,"references":{"full":"%s!44"},"title":%q,"state":"opened"}]`, name, name)
	}))
	defer server.Close()
	ctx := tracker.WithHosted(context.Background(), tracker.HostedAccount{
		ID: "test", Provider: "GitLab", Token: "fixture", Host: strings.TrimPrefix(server.URL, "https://"), HTTP: server.Client(),
	})
	req := Request{Action: "review", MergeRequestFilter: gitlab.MergeRequestFilter{Labels: "scope,ui", OrderBy: "title", Sort: "asc"}}
	rows, err := gitlabInbox(ctx, []string{"team/web", "team/app", "team/core"}, req, 1, false, github.IssueFilter{})
	if err != nil || len(rows) != 3 || rows[0].Repo != "team/app" || rows[2].Repo != "team/web" || userCalls.Load() != 1 {
		t.Fatalf("queue %+v user requests %d error %v", rows, userCalls.Load(), err)
	}
}

func TestGitLabQueuePagesAreSortedAcrossRepositories(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		repo := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/v4/projects/"), "/merge_requests")
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		size, _ := strconv.Atoi(r.URL.Query().Get("per_page"))
		total := map[string]int{"team/big": 130, "team/small": 20}[repo]
		rows := []string{}
		for i := (page - 1) * size; i < min(page*size, total); i++ {
			day := 1000 - i
			if repo == "team/small" {
				day = 1000 - i*2
			}
			rows = append(rows, fmt.Sprintf(`{"iid":%d,"references":{"full":"%s!%d"},"state":"opened","updated_at":"%04d"}`, i+1, repo, i+1, day))
		}
		fmt.Fprintf(w, "[%s]", strings.Join(rows, ","))
	}))
	defer server.Close()
	ctx := tracker.WithHosted(t.Context(), tracker.HostedAccount{ID: "test", Provider: "GitLab", Token: "fixture", Host: strings.TrimPrefix(server.URL, "https://"), HTTP: server.Client()})
	seen, last := map[string]bool{}, "9999"
	for page, want := range []int{30, 30, 30, 30, 30, 0} {
		rows, err := gitlabInbox(ctx, []string{"team/big", "team/small"}, Request{Action: "all"}, page+1, false, github.IssueFilter{})
		if err != nil || len(rows) != want {
			t.Fatalf("page %d has %d rows: %v", page+1, len(rows), err)
		}
		for _, row := range rows {
			if seen[row.Repo+row.ID] || row.Updated > last {
				t.Fatalf("page %d repeats or misplaces %s%s", page+1, row.Repo, row.ID)
			}
			seen[row.Repo+row.ID], last = true, row.Updated
		}
	}
}

func TestFilterOptionsCombineRepositories(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.EscapedPath() {
		case "/api/v4/projects/team%2Fweb/labels":
			fmt.Fprint(w, `[{"name":"ui","color":"#ff0000"},{"name":"bug","color":"#00ff00"}]`)
		case "/api/v4/projects/team%2Fapp/labels":
			fmt.Fprint(w, `[{"name":"bug","color":"#00ff00"}]`)
		case "/api/v4/projects/team%2Fweb/milestones":
			fmt.Fprint(w, `[{"title":"18.0"}]`)
		default:
			http.Error(w, "{}", http.StatusForbidden)
		}
	}))
	defer server.Close()
	ctx := tracker.WithHosted(t.Context(), tracker.HostedAccount{ID: "test", Provider: "GitLab", Token: "fixture", Host: strings.TrimPrefix(server.URL, "https://"), HTTP: server.Client()})
	repos := []string{"team/web", "team/app"}
	if got, err := filterOptions(ctx, repos, true, "labels", ""); err != nil || !slices.Equal(got, []filterOption{{Name: "bug", Color: "00ff00"}, {Name: "ui", Color: "ff0000"}}) {
		t.Fatal(got, err)
	}
	if got, err := filterOptions(ctx, repos, true, "milestone", "18"); err != nil || !slices.Equal(got, []filterOption{{Name: "18.0"}}) {
		t.Fatal("one closed repository must not hide the rest", got, err)
	}
	if _, err := filterOptions(ctx, repos, true, "targetBranch", ""); err == nil {
		t.Fatal("a complete failure must be reported")
	}
}
