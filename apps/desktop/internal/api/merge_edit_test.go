package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestHostedMergeReviewHTTP(t *testing.T) {
	oldStore, oldClient := tracker.DefaultSecretStore, integrationHTTPClient
	tracker.DefaultSecretStore = &memorySecretStore{}
	t.Cleanup(func() { tracker.DefaultSecretStore = oldStore; integrationHTTPClient = oldClient })
	const root = "/api/v4/projects/org/repo/merge_requests/31"
	sha, base, start := strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("c", 40)
	const file = "src/records.ts"
	const lines = 90000
	var writes, pages atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Private-Token") != "fixture" {
			t.Error("wrong credentials")
		}
		switch r.Method + " " + r.URL.Path {
		case "GET " + root:
			fmt.Fprintf(w, `{"iid":31,"title":"Fix","state":"opened","source_branch":"work","target_branch":"main","sha":%q,"diff_refs":{"base_sha":%q,"start_sha":%q,"head_sha":%q},"milestone":{"id":12,"title":"Release"},"updated_at":"revision","lock_version":17,"web_url":"https://%s/org/repo/-/merge_requests/31"}`, sha, base, start, sha, r.Host)
		case "GET " + root + "/approvals":
			fmt.Fprint(w, "{}")
		case "GET " + root + "/discussions":
			fmt.Fprint(w, "[]")
		case "POST /api/graphql":
			fmt.Fprint(w, `{"data":{"project":{"mergeRequest":{"notes":{"nodes":[]}}}}}`)
		case "GET " + root + "/diffs":
			pages.Add(1)
			switch r.URL.Query().Get("page") {
			case "1":
				rows := []map[string]any{{"new_path": file, "old_path": file, "new_file": true, "diff": "@@ -0,0 +1,90000 @@\n" + strings.Repeat("+const n = 0;\n", lines)}}
				for i := 1; i < 100; i++ {
					rows = append(rows, map[string]any{"new_path": fmt.Sprintf("src/%d.ts", i), "diff": "@@ -1 +1 @@\n-a\n+b"})
				}
				_ = json.NewEncoder(w).Encode(rows)
			case "2":
				fmt.Fprint(w, `[{"new_path":"tail.go","collapsed":true}]`)
			default:
				t.Error("extra diff request")
			}
		case "GET " + root + "/changes":
			fmt.Fprintf(w, `{"iid":31,"sha":%q,"changes":[{"new_path":"tail.go","diff":"+more"}]}`, sha)
		case "GET " + root + "/commits":
			fmt.Fprintf(w, `[{"id":%q,"author_name":"Alex Fox","author_email":"alex.fox@corp.test","committer_name":"Robin","message":"Fix\n\nBody","parent_ids":[%q]}]`, sha, base)
		case "PUT " + root:
			var fields map[string]any
			if json.NewDecoder(r.Body).Decode(&fields) != nil || fields["title"] != "Draft: Fix" || fields["lock_version"] != float64(17) || len(fields) != 2 {
				t.Error("unexpected draft write", fields)
			}
			writes.Add(1)
			fmt.Fprint(w, `{"iid":31,"title":"Draft: Fix","draft":true,"state":"opened"}`)
		case "POST " + root + "/discussions":
			var comment struct {
				Body     string
				Position map[string]any
			}
			if json.NewDecoder(r.Body).Decode(&comment) != nil || comment.Body != "Check last line" || comment.Position["new_line"] != float64(lines) || comment.Position["new_path"] != file || comment.Position["base_sha"] != base || comment.Position["start_sha"] != start || comment.Position["head_sha"] != sha || comment.Position["old_line"] != nil {
				t.Error("wrong line request", comment)
			}
			writes.Add(1)
			fmt.Fprint(w, `{"id":"discussion","notes":[{"id":1}]}`)
		default:
			t.Errorf("unexpected call %s %s", r.Method, r.URL)
		}
	}))
	defer server.Close()
	integrationHTTPClient = server.Client()
	account := tracker.HostedAccount{Provider: "GitLab", ID: "office", Host: strings.TrimPrefix(server.URL, "https://"), Token: "fixture"}
	if err := (hostedAccounts{Accounts: []tracker.HostedAccount{account}}).save(t.Context()); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	saveSpaces(t, a, model.Space{ID: "work", Name: "Work", Accounts: map[string]string{"GitLab": account.ID}})
	call := func(route string, params map[string]any) string {
		t.Helper()
		body := map[string]any{"provider": "GitLab", "spaceId": "work", "account": map[string]string{"siteId": "office"}, "name": "org/repo", "offset": 31, "expectedSha": sha}
		for k, v := range params {
			body[k] = v
		}
		return postJSON(t, a, "hosted/inbox/"+route, body).Body.String()
	}
	var detail gitlab.ReviewDetail
	if err := json.Unmarshal([]byte(call("detail", nil)), &detail); err != nil || detail.Item == nil || detail.Item.HeadSHA != sha || detail.Settings.BaseSHA != base || detail.Settings.MilestoneID != 12 || detail.Settings.Updated != "revision" {
		t.Fatalf("incomplete detail %v %+v", err, detail)
	}
	var files []reviewFile
	if err := json.Unmarshal([]byte(call("diff", nil)), &files); err != nil || len(files) != 101 || !files[100].Collapsed || strings.Count(files[0].Patch, "\n") != lines+1 || pages.Load() != 2 {
		t.Fatalf("files %d %v", len(files), err)
	}
	if raw := call("file", map[string]any{"path": "tail.go"}); !strings.Contains(raw, "+more") {
		t.Error(raw)
	}
	if raw := call("commits", nil); !strings.Contains(raw, `"login":"alex.fox"`) || !strings.Contains(raw, "Body") || strings.Contains(raw, "@corp.test") {
		t.Error(raw)
	}
	call("inline", map[string]any{"position": map[string]any{"oldPath": file, "newPath": file, "newLine": lines, "baseSha": base, "startSha": start}, "text": "Check last line"})
	call("edit", map[string]any{"mergeEdit": map[string]any{"updated": "revision", "draft": true}})
	if writes.Load() != 2 {
		t.Fatalf("expected exactly two writes, got %d", writes.Load())
	}
	for _, route := range []string{"hosted/inbox/edit", "hosted/inbox/inline"} {
		stale := Request{Provider: "GitLab", SpaceID: "work", Account: tracker.Account{SiteID: "other"}, Name: "org/repo", Offset: 31, ExpectedSHA: sha}
		if _, err := a.hostedRoute(t.Context(), route, stale); err == nil {
			t.Error("stale account accepted", route)
		}
	}
}
