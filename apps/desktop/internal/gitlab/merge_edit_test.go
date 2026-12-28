package gitlab

import (
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
)

func TestMergeRequestEditsPreserveUnchangedFields(t *testing.T) {
	const base = "/api/v4/projects/team/service/merge_requests/12"
	sha := strings.Repeat("a", 40)
	var sent atomic.Int32
	var draft, deny atomic.Bool
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != base {
			t.Errorf("unexpected path %s", r.URL)
			http.NotFound(w, r)
			return
		}
		switch r.Method {
		case "GET":
			title := "Fix"
			if draft.Load() {
				title = "[Draft] Fix"
			}
			fmt.Fprintf(w, `{"iid":12,"title":%q,"state":"opened","source_branch":"feat","target_branch":"main","sha":%q,"draft":%t,"lock_version":0,"updated_at":"revision","source_project_id":3,"target_project_id":4,"web_url":"https://%s/team/service/-/merge_requests/12"}`, title, sha, draft.Load(), r.Host)
		case "PUT":
			var payload map[string]any
			if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
				t.Error(err)
			}
			count := sent.Add(1)
			if deny.Load() {
				w.WriteHeader(403)
				return
			}
			expected := map[string]any{"title": "Draft: Fix", "lock_version": float64(0)}
			if count == 2 {
				expected["title"] = "Fix"
			}
			if count == 3 {
				expected = map[string]any{"title": "Edited", "description": "", "lock_version": float64(0), "milestone_id": float64(0), "squash": true, "remove_source_branch": false, "allow_collaboration": true, "target_branch": "stable", "discussion_locked": true, "merge_after": "2027-01-03T11:00:00Z"}
			}
			if !reflect.DeepEqual(expected, payload) {
				t.Errorf("body %#v, want %#v", payload, expected)
			}
			draft.Store(count == 1)
			fmt.Fprintf(w, `{"iid":12,"title":%q,"draft":%t,"state":"opened"}`, payload["title"], draft.Load())
		default:
			t.Error(r.Method)
		}
	})
	yes, no := true, false
	toggle := func(on bool) MergeEdit { return MergeEdit{Updated: "revision", Draft: &on} }
	save := func(id string, params MergeEdit, ok bool) {
		t.Helper()
		err := EditMergeRequest(ctx, "team/service", 12, id, params)
		if (err == nil) != ok {
			t.Fatalf("save %v: %v", ok, err)
		}
	}
	save(strings.Repeat("b", 40), toggle(true), false)
	save(sha, MergeEdit{Updated: "previous", Draft: &yes}, false)
	save(sha, MergeEdit{Updated: "revision", StateEvent: "reopen"}, false)
	save(sha, toggle(true), true)
	save(sha, toggle(false), true)
	title, description, target, date, zero := "Edited", "", "stable", "2027-01-03T14:00:00+03:00", int64(0)
	save(sha, MergeEdit{Updated: "revision", Title: &title, Description: &description, Target: &target, MergeAfter: &date, MilestoneID: &zero, Squash: &yes, RemoveSourceBranch: &no, AllowCollaboration: &yes, DiscussionLocked: &yes}, true)
	deny.Store(true)
	save(sha, toggle(true), false)
	if sent.Load() != 4 {
		t.Fatalf("unexpected writes %d", sent.Load())
	}
}

func TestMergeEditStateAndDraftPrefixes(t *testing.T) {
	for _, title := range []string{"(Draft) Widget", "[draft] Widget", "WIP: Widget", "Draft: [WIP] Widget", "Draft: Widget"} {
		var mr mergeRequest
		mr.State, mr.Title = "opened", title
		no := false
		fields, err := (MergeEdit{Draft: &no}).fields(mr)
		if err != nil || fields["title"] != "Widget" || len(fields) != 1 {
			t.Errorf("title %s: %v %v", title, fields, err)
		}
	}
	for state, event := range map[string]string{"opened": "close", "closed": "reopen"} {
		var mr mergeRequest
		mr.State = state
		f, err := (MergeEdit{StateEvent: event}).fields(mr)
		if err != nil || f["state_event"] != event || len(f) != 1 {
			t.Error(f, err)
		}
	}
}

func TestLineCommentsPinBothSidesOfRenamedFiles(t *testing.T) {
	const base = "/api/v4/projects/team/service/merge_requests/12"
	sha, from, start := strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("c", 40)
	var sent atomic.Int32
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET " + base:
			fmt.Fprintf(w, `{"iid":12,"state":"opened","sha":%q,"diff_refs":{"base_sha":%q,"head_sha":%q,"start_sha":%q},"web_url":"https://%s/team/service/-/merge_requests/12"}`, sha, from, sha, start, r.Host)
		case "POST " + base + "/discussions":
			var payload struct {
				Body     string
				Position map[string]any
			}
			if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || payload.Body != "Please check" {
				t.Errorf("bad message %v", err)
			}
			n := sent.Add(1)
			expected := map[string]any{"base_sha": from, "head_sha": sha, "start_sha": start, "old_path": "old.go", "new_path": "new.go", "position_type": "text"}
			if n != 1 {
				expected["old_line"] = float64(4)
			}
			if n != 2 {
				expected["new_line"] = float64(8)
			}
			if !reflect.DeepEqual(payload.Position, expected) {
				t.Errorf("bad position %#v expected %#v", payload.Position, expected)
			}
			fmt.Fprint(w, `{"id":"thread","notes":[{"id":12}]}`)
		case "GET " + base + "/changes":
			if r.URL.Query().Get("access_raw_diffs") != "true" {
				t.Error("expected expanded diff")
			}
			fmt.Fprintf(w, `{"iid":12,"sha":%q,"changes":[{"new_path":"new.go","diff":"+new"}]}`, sha)
		default:
			t.Error(r.URL)
		}
	})
	p := LinePosition{BaseSHA: from, StartSHA: start, OldPath: "old.go", NewPath: "new.go"}
	send := func(sha string, ok bool) {
		t.Helper()
		err := CommentOnLine(ctx, "team/service", 12, sha, p, " Please check ")
		if (err == nil) != ok {
			t.Fatalf("send %v: %v", ok, err)
		}
	}
	send(sha, false)
	p.NewLine = 8
	send(sha, true)
	p.OldLine, p.NewLine = 4, 0
	send(sha, true)
	p.NewLine = 8
	send(sha, true)
	send(start, false)
	p.BaseSHA = start
	send(sha, false)
	if sent.Load() != 3 {
		t.Fatal("stale revision accepted")
	}
	if text, err := ExpandedFile(ctx, "team/service", 12, sha, "new.go"); text != "+new" || err != nil {
		t.Fatal(text, err)
	}
	if _, err := ExpandedFile(ctx, "team/service", 12, from, "new.go"); err == nil {
		t.Error("stale diff")
	}
}
