package gitlab

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func pipelineFixtureServer(t *testing.T, fork bool) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	posts := &atomic.Int32{}
	created := &atomic.Bool{}
	webHost := ""
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("PRIVATE-TOKEN") != "fixture-token" {
			t.Errorf("unexpected token for %s", r.URL.Path)
		}
		sourceID, targetID := 10, 10
		if fork {
			sourceID = 20
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /api/v4/projects/org/repo/merge_requests/31":
			fmt.Fprintf(w, `{"iid":31,"state":"opened","sha":"head-sha","source_branch":"feature","web_url":%q,"source_project_id":%d,"target_project_id":%d}`, "https://"+webHost+"/org/repo/-/merge_requests/31", sourceID, targetID)
		case "GET /api/v4/projects/org/repo/merge_requests/31/pipelines":
			if fork {
				fmt.Fprintf(w, `[{"id":77,"project_id":20,"sha":"fork-sha","ref":"refs/merge-requests/31/head","status":"failed","web_url":%q},{"id":78,"project_id":10,"sha":"parent-sha","ref":"refs/merge-requests/31/merge","status":"failed"},{"id":79,"sha":"unknown-sha","ref":"refs/merge-requests/31/head","status":"failed"}]`, "https://"+webHost+"/org/fork/-/pipelines/77")
				return
			}
			if created.Load() {
				fmt.Fprintf(w, `[{"id":90,"project_id":10,"sha":"head-sha","ref":"refs/merge-requests/31/head","status":"pending","source":"merge_request_event","web_url":%q},{"id":77,"project_id":10,"sha":"sha-77","ref":"refs/merge-requests/31/head","status":"failed","source":"merge_request_event"}]`, "https://"+webHost+"/org/repo/-/pipelines/90")
				return
			}
			page, _ := strconv.Atoi(r.URL.Query().Get("page"))
			if page == 2 {
				fmt.Fprint(w, `[]`)
				return
			}
			rows := make([]string, 0, PipelinePageSize)
			for i := 1; i <= PipelinePageSize; i++ {
				id := int64(i)
				if i == 1 {
					id = 77
				}
				rows = append(rows, fmt.Sprintf(`{"id":%d,"project_id":10,"sha":"sha-%d","ref":"refs/merge-requests/31/head","status":"failed","created_at":"2026-12-26T00:00:00Z"}`, id, id))
			}
			fmt.Fprintf(w, "[%s]", strings.Join(rows, ","))
		case "GET /api/v4/projects/org/repo/pipelines/77", "GET /api/v4/projects/org/fork/pipelines/77", "GET /api/v4/projects/20/pipelines/77":
			projectID := 10
			sha := "sha-77"
			if fork {
				projectID = 20
				sha = "fork-sha"
			}
			projectPath := "org/repo"
			if projectID == 20 {
				projectPath = "org/fork"
			}
			fmt.Fprintf(w, `{"id":77,"project_id":%d,"sha":%q,"ref":"refs/merge-requests/31/head","status":"failed","source":"merge_request_event","web_url":%q,"created_at":"2026-12-26T00:00:00Z","user":{"username":"dev"}}`, projectID, sha, "https://"+webHost+"/"+projectPath+"/-/pipelines/77")
		case "GET /api/v4/projects/20", "GET /api/v4/projects/20/", "GET /api/v4/projects/org/fork/":
			fmt.Fprintf(w, `{"id":20,"path_with_namespace":"org/fork","web_url":%q}`, "https://"+webHost+"/org/fork")
		case "GET /api/v4/projects/org/repo/pipelines/77/jobs", "GET /api/v4/projects/org/fork/pipelines/77/jobs", "GET /api/v4/projects/20/pipelines/77/jobs":
			jobRepo := "org/repo"
			if fork {
				jobRepo = "org/fork"
			}
			fmt.Fprintf(w, `[{"id":701,"name":"test","stage":"test","status":"failed","allow_failure":false,"web_url":%q,"duration":1.25,"started_at":"2026-12-26T00:00:01Z","finished_at":"2026-12-26T00:00:02Z"},{"id":700,"name":"build","stage":"build","status":"success","web_url":%q}]`, "https://"+webHost+"/"+jobRepo+"/-/jobs/701", "https://"+webHost+"/"+jobRepo+"/-/jobs/700")
		case "GET /api/v4/projects/org/repo/jobs/701", "GET /api/v4/projects/org/fork/jobs/701", "GET /api/v4/projects/20/jobs/701":
			projectID := 10
			jobRepo := "org/repo"
			if fork {
				projectID = 20
				jobRepo = "org/fork"
			}
			fmt.Fprintf(w, `{"id":701,"name":"test","status":"failed","web_url":%q,"pipeline":{"id":77,"project_id":%d}}`, "https://"+webHost+"/"+jobRepo+"/-/jobs/701", projectID)
		case "GET /api/v4/projects/org/repo/jobs/702":
			fmt.Fprint(w, `{"id":701,"name":"test","status":"failed","pipeline":{"id":77,"project_id":10}}`)
		case "GET /api/v4/projects/org/repo/jobs/701/trace", "GET /api/v4/projects/org/fork/jobs/701/trace", "GET /api/v4/projects/20/jobs/701/trace":
			w.Write([]byte(strings.Repeat("a", PipelineLogTailLimit+23) + "TAIL"))
		case "POST /api/v4/projects/org/repo/merge_requests/31/pipelines":
			time.Sleep(50 * time.Millisecond)
			posts.Add(1)
			created.Store(true)
			fmt.Fprintf(w, `{"id":90,"project_id":10,"sha":"head-sha","ref":"refs/merge-requests/31/head","status":"pending","source":"merge_request_event","web_url":%q}`, "https://"+webHost+"/org/repo/-/pipelines/90")
		case "POST /api/v4/projects/org/repo/pipelines/77/retry", "POST /api/v4/projects/org/fork/pipelines/77/retry", "POST /api/v4/projects/20/pipelines/77/retry":
			posts.Add(1)
			projectID := 10
			sha := "sha-77"
			if fork {
				projectID = 20
				sha = "fork-sha"
			}
			projectPath := "org/repo"
			if projectID == 20 {
				projectPath = "org/fork"
			}
			fmt.Fprintf(w, `{"id":77,"project_id":%d,"sha":%q,"ref":"refs/merge-requests/31/head","status":"pending","source":"merge_request_event","web_url":%q}`, projectID, sha, "https://"+webHost+"/"+projectPath+"/-/pipelines/77")
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL.String())
			http.NotFound(w, r)
		}
	}))
	webHost = strings.TrimPrefix(server.URL, "https://")
	t.Cleanup(server.Close)
	return server, posts
}

func pipelineContextFor(t *testing.T, server *httptest.Server) context.Context {
	t.Helper()
	return tracker.WithHosted(context.Background(), tracker.HostedAccount{ID: "fixture", Provider: "GitLab", Host: strings.TrimPrefix(server.URL, "https://"), Token: "fixture-token", HTTP: server.Client()})
}

func TestMRPipelinesPaginationAndHead(t *testing.T) {
	server, _ := pipelineFixtureServer(t, false)
	page, err := MRPipelines(pipelineContextFor(t, server), "", "org/repo", 31, 1, strings.TrimPrefix(server.URL, "https://"))
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Pipelines) != PipelinePageSize || !page.HasMore || page.HeadSHA != "head-sha" || page.SourceBranch != "feature" || page.Fork || !page.CanRun {
		t.Fatalf("unexpected pipeline page %+v", page)
	}
	page, err = MRPipelines(pipelineContextFor(t, server), "", "org/repo", 31, 2, strings.TrimPrefix(server.URL, "https://"))
	if err != nil || len(page.Pipelines) != 0 || page.HasMore {
		t.Fatalf("unexpected final page %+v, %v", page, err)
	}
}

func TestMRPipelineJobsAndBoundedTailLog(t *testing.T) {
	server, _ := pipelineFixtureServer(t, false)
	ctx := pipelineContextFor(t, server)
	host := strings.TrimPrefix(server.URL, "https://")
	page, err := MRJobs(ctx, "", "org/repo", 31, 77, "sha-77", 1, host)
	if err != nil || len(page.Jobs) != 2 || page.HasMore || page.Jobs[0].ID != 701 || page.Jobs[0].AllowFailure {
		t.Fatalf("unexpected job page %+v, %v", page, err)
	}
	log, truncated, err := MRPipelineLog(ctx, "", "org/repo", 31, 77, 701, "sha-77", host)
	if err != nil || !truncated || len(log) != PipelineLogTailLimit || !strings.HasSuffix(log, "TAIL") {
		t.Fatalf("unexpected bounded log len=%d truncated=%v err=%v", len(log), truncated, err)
	}
	if _, _, err = MRPipelineLog(ctx, "", "org/repo", 31, 77, 702, "sha-77", host); err == nil {
		t.Fatal("accepted a job outside the selected pipeline")
	}
}

func TestCreateAndRetryMRPipeline(t *testing.T) {
	server, posts := pipelineFixtureServer(t, false)
	ctx := pipelineContextFor(t, server)
	host := strings.TrimPrefix(server.URL, "https://")
	type createResult struct {
		Pipeline Pipeline
		Err      error
	}
	results := make(chan createResult, 2)
	for range 2 {
		go func() {
			pipeline, err := CreateMRPipeline(ctx, "", "org/repo", 31, "head-sha", host)
			results <- createResult{Pipeline: pipeline, Err: err}
		}()
	}
	createdCount := 0
	blockedCount := 0
	for range 2 {
		result := <-results
		if result.Err == nil && result.Pipeline.ID == 90 && result.Pipeline.Source == "merge_request_event" {
			createdCount++
		} else if result.Err != nil && strings.Contains(result.Err.Error(), "already in progress") {
			blockedCount++
		} else {
			t.Fatalf("unexpected pipeline create %+v posts=%d err=%v", result.Pipeline, posts.Load(), result.Err)
		}
	}
	if createdCount != 1 || blockedCount != 1 || posts.Load() != 1 {
		t.Fatalf("duplicate create reached GitLab: posts=%d", posts.Load())
	}
	if created, err := CreateMRPipeline(ctx, "", "org/repo", 31, "head-sha", host); err != nil || created.ID != 90 || posts.Load() != 2 {
		t.Fatalf("a later explicit create was blocked: pipeline=%+v posts=%d err=%v", created, posts.Load(), err)
	}
	if _, err := CreateMRPipeline(ctx, "", "org/repo", 31, "stale-head", host); err == nil || posts.Load() != 2 {
		t.Fatalf("stale create reached GitLab: posts=%d err=%v", posts.Load(), err)
	}
	var err error
	retried, err := RetryMRPipeline(ctx, "", "org/repo", 31, 77, "sha-77", host)
	if err != nil || retried.Status != "pending" || retried.CanRetry || posts.Load() != 3 {
		t.Fatalf("unexpected retry %+v posts=%d err=%v", retried, posts.Load(), err)
	}
	if _, err = RetryMRPipeline(ctx, "", "org/repo", 31, 77, "wrong-sha", host); err == nil || posts.Load() != 3 {
		t.Fatalf("stale retry reached GitLab: posts=%d err=%v", posts.Load(), err)
	}
}

func TestForkPipelineControls(t *testing.T) {
	server, posts := pipelineFixtureServer(t, true)
	ctx := pipelineContextFor(t, server)
	host := strings.TrimPrefix(server.URL, "https://")
	page, err := MRPipelines(ctx, "", "org/repo", 31, 1, host)
	if err != nil || !page.Fork || page.CanRun || len(page.Pipelines) != 3 {
		t.Fatalf("unexpected fork pipeline page %+v, %v", page, err)
	}
	if !page.Pipelines[0].External || !page.Pipelines[0].CanRetry || page.Pipelines[1].External || page.Pipelines[1].CanRetry || !page.Pipelines[2].External || page.Pipelines[2].CanRetry {
		t.Fatalf("unexpected fork pipeline safety %+v", page.Pipelines)
	}
	if _, err = CreateMRPipeline(ctx, "", "org/repo", 31, "head-sha", host); err == nil || posts.Load() != 0 {
		t.Fatalf("fork create reached GitLab: posts=%d err=%v", posts.Load(), err)
	}
	if _, err = RetryMRPipeline(ctx, "", "org/repo", 31, 78, "parent-sha", host); err == nil || posts.Load() != 0 {
		t.Fatalf("parent fork pipeline retry reached GitLab: posts=%d err=%v", posts.Load(), err)
	}
	retried, err := RetryMRPipeline(ctx, "", "org/repo", 31, 77, "fork-sha", host)
	if err != nil || retried.Status != "pending" || posts.Load() != 1 {
		t.Fatalf("source fork pipeline could not be retried: %+v posts=%d err=%v", retried, posts.Load(), err)
	}
	if _, err = MRJobs(ctx, "", "org/repo", 31, 79, "unknown-sha", 1, host); err == nil {
		t.Fatal("accepted a pipeline with unknown fork context")
	}
}

func TestPipelineRetryStatusesAndMRRefs(t *testing.T) {
	normal := pipelineContext{ForkKnown: true, MR: mergeRequest{SourceProjectID: 10, TargetProjectID: 10}}
	fork := pipelineContext{ForkKnown: true, Fork: true, MR: mergeRequest{SourceProjectID: 20, TargetProjectID: 10}}
	for status, want := range map[string]bool{"failed": true, "canceled": true, "running": false, "pending": false, "success": false, "skipped": false} {
		if got := pipelineCanRetry(normal, 10, status); got != want {
			t.Fatalf("normal project status %s retry=%v, want %v", status, got, want)
		}
	}
	if !pipelineCanRetry(fork, 20, "failed") || pipelineCanRetry(fork, 10, "failed") || pipelineCanRetry(fork, 0, "failed") {
		t.Fatal("fork retry policy did not distinguish source, parent, and unknown projects")
	}
	for ref, want := range map[string]bool{
		"refs/merge-requests/31/head":  true,
		"refs/merge-requests/31/merge": true,
		"refs/merge-requests/31/train": true,
		"refs/merge-requests/32/head":  false,
		"feature/31":                   false,
	} {
		if got := isMergeRequestPipeline(pipelineRecord{Ref: ref}, 31); got != want {
			t.Fatalf("ref %s MR=%v, want %v", ref, got, want)
		}
	}
}

func TestPipelineCLIAndMRPathValidation(t *testing.T) {
	dir := t.TempDir()
	script := `#!/bin/sh
case "$*" in
  *merge_requests/31/pipelines?per_page*) printf '[{"id":77,"project_id":10,"sha":"sha-77","ref":"refs/merge-requests/31/head","status":"failed"}]';;
  *merge_requests/31) printf '{"iid":31,"state":"opened","sha":"head-sha","source_branch":"feature","web_url":"https://gitlab.com/org/repo/-/merge_requests/31","source_project_id":10,"target_project_id":10}';;
  *pipelines/77/jobs*) printf '[{"id":701,"name":"test","stage":"test","status":"failed","web_url":"https://gitlab.com/org/repo/-/jobs/701"}]';;
  *jobs/701) printf '{"id":701,"name":"test","status":"failed","web_url":"https://gitlab.com/org/repo/-/jobs/701","pipeline":{"id":77,"project_id":10}}';;
  *pipelines/77) printf '{"id":77,"project_id":10,"sha":"sha-77","ref":"refs/merge-requests/31/head","status":"failed","source":"merge_request_event"}';;
  *jobs/701/trace) printf 'failed in glab log';;
  *-X\ POST*merge_requests/31/pipelines) printf '{"id":90,"project_id":10,"sha":"head-sha","ref":"refs/merge-requests/31/head","status":"pending","source":"merge_request_event"}';;
  *pipelines/77/retry) printf '{"id":77,"project_id":10,"sha":"sha-77","ref":"refs/merge-requests/31/head","status":"pending","source":"merge_request_event"}';;
  *) exit 5;;
esac
`
	testcli.Script(t, filepath.Join(dir, "glab"), script)
	testcli.PrependPath(t, dir)
	page, err := MRPipelines(context.Background(), dir, "org/repo", 31, 1, "gitlab.com")
	if err != nil || len(page.Pipelines) != 1 || page.HeadSHA != "head-sha" {
		t.Fatalf("unexpected CLI pipeline page %+v %v", page, err)
	}
	jobs, err := MRJobs(context.Background(), dir, "org/repo", 31, 77, "sha-77", 1, "gitlab.com")
	if err != nil || len(jobs.Jobs) != 1 || jobs.Jobs[0].ID != 701 {
		t.Fatalf("unexpected CLI jobs %+v %v", jobs, err)
	}
	log, truncated, err := MRPipelineLog(context.Background(), dir, "org/repo", 31, 77, 701, "sha-77", "gitlab.com")
	if err != nil || truncated || log != "failed in glab log" {
		t.Fatalf("unexpected CLI log %q truncated=%v err=%v", log, truncated, err)
	}
	created, err := CreateMRPipeline(context.Background(), dir, "org/repo", 31, "head-sha", "gitlab.com")
	if err != nil || created.ID != 90 {
		t.Fatalf("unexpected CLI create %+v %v", created, err)
	}
	retried, err := RetryMRPipeline(context.Background(), dir, "org/repo", 31, 77, "sha-77", "gitlab.com")
	if err != nil || retried.Status != "pending" {
		t.Fatalf("unexpected CLI retry %+v %v", retried, err)
	}
	if _, err = MRPipelines(context.Background(), dir, "org/../repo", 31, 1, "gitlab.com"); err == nil {
		t.Fatal("accepted a traversal repository")
	}
}

func TestMRPipelineLogCLIKeepsOnlyTail(t *testing.T) {
	dir := t.TempDir()
	script := `#!/bin/sh
case "$*" in
  *merge_requests/31/pipelines?per_page*) printf '[{"id":77,"project_id":10,"sha":"sha-77","ref":"refs/merge-requests/31/head","status":"failed"}]';;
  *merge_requests/31) printf '{"iid":31,"state":"opened","sha":"head-sha","source_branch":"feature","web_url":"https://gitlab.com/org/repo/-/merge_requests/31","source_project_id":10,"target_project_id":10}';;
  *pipelines/77/jobs*) printf '[{"id":701,"name":"test","stage":"test","status":"failed"}]';;
  *jobs/701) printf '{"id":701,"name":"test","status":"failed","pipeline":{"id":77,"project_id":10}}';;
  *pipelines/77) printf '{"id":77,"project_id":10,"sha":"sha-77","ref":"refs/merge-requests/31/head","status":"failed","source":"merge_request_event"}';;
  *jobs/701/trace) i=0; while [ "$i" -lt 20000 ]; do printf 'large-log-line-'; i=$((i + 1)); done; printf 'TAIL';;
  *) exit 5;;
esac
`
	testcli.Script(t, filepath.Join(dir, "glab"), script)
	testcli.PrependPath(t, dir)
	log, truncated, err := MRPipelineLog(context.Background(), dir, "org/repo", 31, 77, 701, "sha-77", "gitlab.com")
	if err != nil || !truncated || len(log) != PipelineLogTailLimit || !strings.HasSuffix(log, "TAIL") {
		t.Fatalf("unexpected CLI tail len=%d truncated=%v err=%v", len(log), truncated, err)
	}
}

func TestGitLabPipelineResourceURLs(t *testing.T) {
	const project = "org/team/repo"
	for raw, valid := range map[string]bool{
		"https://host.test/org/team/repo/-/pipelines/73":         true,
		"https://host.test/org/team/repo/pipelines/73":           true,
		"https://host.test/org/team/repo/-/pipelines/73/":        true,
		"https://host.test/org/team/repo/-/pipelines/72":         false,
		"https://host.test/org/other/repo/-/pipelines/73":        false,
		"https://host.test.invalid/org/team/repo/-/pipelines/73": false,
		"https://host.test/org/team/repo/../repo/-/pipelines/73": false,
		"https://user@host.test/org/team/repo/-/pipelines/73":    false,
		"https://host.test/org/team/repo/-/jobs/73":              false,
	} {
		if got := validateProjectResourceURL(raw, "host.test", project, "pipelines", 73) == nil; got != valid {
			t.Errorf("URL %s, valid %v want %v", raw, got, valid)
		}
	}
	c := pipelineContext{TargetHost: "host.test", TargetPath: project, ForkKnown: true}
	if got := mapPipeline(c, pipelineRecord{ID: 73, Status: "failed"}); got.WebURL != "https://host.test/org/team/repo/-/pipelines/73" || !got.CanRetry {
		t.Errorf("missing pipeline details %+v", got)
	}
	if isMergeRequestPipeline(pipelineRecord{Source: "merge_request_event", Ref: "refs/merge-requests/2/head"}, 1) {
		t.Error("accepted a ref for a different MR")
	}
}
