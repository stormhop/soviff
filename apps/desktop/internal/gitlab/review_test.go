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
