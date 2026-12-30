package gitlab

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

func TestInboxApprovalsCheckRevisionPermissionsAndPreserveParticipants(t *testing.T) {
	sha := strings.Repeat("a", 40)
	const base = "/api/v4/projects/team/service/merge_requests/12"
	var approved, forbid, password atomic.Bool
	var writes atomic.Int32
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET " + base:
			fmt.Fprintf(w, `{"iid":12,"title":"Fix the table","description":"Example","state":"opened","source_branch":"feat","target_branch":"main","sha":%q,"author":{"username":"alice","name":"Alice","avatar_url":"/uploads/user/avatar/1/avatar.jpg"},"assignees":[{"username":"alice","name":"Alice"}],"reviewers":[{"username":"sam","avatar_url":"/uploads/user/avatar/2/avatar.png"}],"head_pipeline":{"id":21,"status":"failed"},"web_url":"https://%s/team/service/-/merge_requests/12"}`, sha, r.Host)
		case "GET " + base + "/discussions":
			fmt.Fprint(w, `[{"id":"one","individual_note":true,"notes":[{"id":42,"body":"Please review","author":{"username":"alice"}}]}]`)
		case "POST /api/graphql":
			fmt.Fprint(w, `{"errors":[{"message":"Unavailable"}]}`)
		case "GET " + base + "/approvals":
			if forbid.Load() {
				http.Error(w, "Forbidden", http.StatusForbidden)
				return
			}
			users := `[]`
			if approved.Load() {
				users = `[{"user":{"username":"sam","name":"Sam Tester"}}]`
			}
			fmt.Fprintf(w, `{"approved_by":%s,"user_has_approved":%t,"user_can_approve":%t,"require_password_to_approve":%t}`,
				users, approved.Load(), !approved.Load(), password.Load())
		case "POST " + base + "/approve":
			var body struct{ SHA string }
			if json.NewDecoder(r.Body).Decode(&body) != nil || body.SHA != sha {
				t.Error("approval was not bound to the reviewed SHA")
			}
			approved.Store(true)
			writes.Add(1)
			fmt.Fprint(w, "{}")
		case "POST " + base + "/unapprove":
			approved.Store(false)
			writes.Add(1)
			w.WriteHeader(http.StatusNoContent)
		default:
			t.Errorf("unexpected GitLab request: %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	})
	change := func(action, revision string, ok bool) {
		t.Helper()
		err := ChangeApproval(ctx, "team/service", 12, action, revision)
		if (err == nil) != ok {
			t.Fatalf("action %q success=%v: %v", action, ok, err)
		}
	}
	original, err := InboxReview(ctx, "team/service", 12)
	if err != nil || original.Approval == nil || !original.Approval.Allowed || original.Item.Author != "alice" ||
		original.Item.Participants["alice"].AvatarURL != "/uploads/user/avatar/1/avatar.jpg" || original.Item.PipelineID != 21 || original.Item.TargetBranch != "main" || original.Item.Body != "Example" {
		t.Fatalf("incomplete merge request %+v %v", original, err)
	}
	change("approve", strings.Repeat("b", 40), false)
	change("unapprove", sha, false)
	change("merge", sha, false)
	password.Store(true)
	change("approve", sha, false)
	password.Store(false)
	change("approve", sha, true)
	change("approve", sha, false)
	review, err := InboxReview(ctx, "team/service", 12)
	if err != nil || !review.Approval.Approved || review.Approvals != 1 || review.Item.Participants["sam"].Name != "Sam Tester" || review.Item.Participants["sam"].AvatarURL != "/uploads/user/avatar/2/avatar.png" {
		t.Fatalf("approval unavailable %+v %v", review, err)
	}
	change("unapprove", sha, true)
	forbid.Store(true)
	change("approve", sha, false)
	review, err = InboxReview(ctx, "team/service", 12)
	if err != nil || review.Approval != nil || len(review.Comments) != 1 || writes.Load() != 2 {
		t.Fatalf("approval failure affected discussions or retried a mutation %+v %v %d", review, err, writes.Load())
	}
}

func TestMergeChecksRevisionBeforeWriting(t *testing.T) {
	sha := strings.Repeat("a", 40)
	const base = "/api/v4/projects/team/service/merge_requests/12"
	var writes atomic.Int32
	var allowed atomic.Bool
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET " + base:
			fmt.Fprintf(w, `{"iid":12,"state":"opened","updated_at":"current","sha":%q,"target_branch":"main","web_url":"https://%s/team/service/-/merge_requests/12","detailed_merge_status":"mergeable","user":{"can_merge":%t}}`, sha, r.Host, allowed.Load())
		case "PUT " + base + "/merge":
			var body struct {
				SHA     string
				Squash  *bool
				Remove  *bool  `json:"should_remove_source_branch"`
				Message string `json:"merge_commit_message"`
				Single  string `json:"squash_commit_message"`
			}
			if json.NewDecoder(r.Body).Decode(&body) != nil || body.SHA != sha || body.Squash == nil || body.Remove == nil ||
				*body.Squash != (writes.Load() == 0) || *body.Remove || body.Message != "Merge work" ||
				(*body.Squash && body.Single != "Combined") || (!*body.Squash && body.Single != "") {
				t.Error(body)
			}
			writes.Add(1)
			fmt.Fprint(w, `{"iid":12,"state":"merged"}`)
		default:
			t.Error(r.URL)
		}
	})
	if err := Merge(ctx, "team/service", 12, "merge", sha, "main", MergeOptions{}); err == nil {
		t.Fatal("missing permission")
	}
	allowed.Store(true)
	for _, change := range [][3]string{{"merge", strings.Repeat("b", 40), "main"}, {"rebase", sha, "main"}, {"merge", sha, "other"}} {
		if err := Merge(ctx, "team/service", 12, change[0], change[1], change[2], MergeOptions{}); err == nil {
			t.Fatal(change)
		}
	}
	if err := Merge(ctx, "team/service", 12, "merge", sha, "main", MergeOptions{Updated: "outdated"}); err == nil {
		t.Fatal("merged stale settings")
	}
	remove := false
	opts := MergeOptions{Updated: "current", RemoveSourceBranch: &remove, MergeCommitMessage: "Merge work", SquashCommitMessage: "Combined"}
	if err := Merge(ctx, "team/service", 12, "squash", sha, "main", opts); err != nil || writes.Load() != 1 {
		t.Fatal(err, writes.Load())
	}
	if err := Merge(ctx, "team/service", 12, "merge", sha, "main", opts); err != nil || writes.Load() != 2 {
		t.Fatal(err, writes.Load())
	}
}
