package gitlab

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

func TestInboxReviewShowsWhoResolvedAndNoteDetails(t *testing.T) {
	const base = "/api/v4/projects/team/service/merge_requests/12"
	var legacy atomic.Bool
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET " + base:
			fmt.Fprintf(w, `{"iid":12,"state":"opened","web_url":"https://%s/team/service/-/merge_requests/12"}`, r.Host)
		case "GET " + base + "/approvals":
			fmt.Fprint(w, `{}`)
		case "GET " + base + "/discussions":
			fmt.Fprint(w, `[
				{"id":"done","notes":[
					{"id":42,"body":"Fix","resolvable":true,"resolved":true,"author":{"username":"bot"},"resolved_by":{"username":"ann","name":"Ann Lee"},"resolved_at":"2026-12-30T10:00:00Z"},
					{"id":43,"body":"Done","resolvable":true,"resolved":true,"author":{"username":"kim"},"resolved_by":{"username":"kim"},"resolved_at":"2026-12-30T11:00:00Z"}]},
				{"id":"open","notes":[
					{"id":44,"body":"Why?","resolvable":true,"resolved":false,"author":{"username":"ann"},"resolved_by":null,"resolved_at":null}]}]`)
		case "POST /api/graphql":
			raw, _ := io.ReadAll(r.Body)
			body := string(raw)
			if legacy.Load() && strings.Contains(body, "maxAccessLevelOfAuthor") {
				fmt.Fprint(w, `{"errors":[{"message":"Field 'maxAccessLevelOfAuthor' doesn't exist on type 'Note'"}]}`)
				return
			}
			role := `"maxAccessLevelOfAuthor":"Developer",`
			if legacy.Load() {
				role = ""
			}
			if strings.Contains(body, "$before") {
				if !strings.Contains(body, "older") {
					t.Error("the cursor was not sent", body)
				}
				fmt.Fprintf(w, `{"data":{"currentUser":{"username":"kim"},"project":{"mergeRequest":{"notes":{"pageInfo":{"hasPreviousPage":false},"nodes":[{"id":"gid://gitlab/Note/42",%s"awardEmoji":{"nodes":[{"name":"heart","user":{"username":"kim","name":"Kim"}}]}}]}}}}}`, role)
				return
			}
			fmt.Fprint(w, `{"data":{"currentUser":{"username":"kim"},"project":{"mergeRequest":{"notes":{"pageInfo":{"hasPreviousPage":true,"startCursor":"older"},"nodes":[{"id":"gid://gitlab/DiscussionNote/43","awardEmoji":{"nodes":[]}}]}}}}}`)
		default:
			t.Errorf("unexpected GitLab request: %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	})
	for _, old := range []bool{false, true} {
		legacy.Store(old)
		review, err := InboxReview(ctx, "team/service", 12)
		if err != nil || len(review.Comments) != 2 {
			t.Fatal(review, err)
		}
		done, open := review.Comments[0], review.Comments[1]
		if !done.Resolved || done.ResolvedBy != "kim" || done.ResolvedAt != "2026-12-30T11:00:00Z" || open.Resolved || open.ResolvedBy != "" || open.ResolvedAt != "" {
			t.Fatalf("resolution = %+v %+v", done, open)
		}
		first := done.Messages[0]
		if !strings.HasSuffix(first.URL, "/merge_requests/12#note_42") {
			t.Fatal(first.URL)
		}
		if (first.Role == "Developer") == old || first.Awards == nil || len(*first.Awards) != 1 || !(*first.Awards)[0].Mine {
			t.Fatalf("first note = %+v", first)
		}
		if reply := done.Messages[1]; reply.Awards == nil || len(*reply.Awards) != 0 || open.Messages[0].Awards != nil {
			t.Fatalf("reactions = %+v %+v", reply, open.Messages[0])
		}
	}
}

func TestReactToMergeRequestComment(t *testing.T) {
	const path = "/api/v4/projects/team/service/merge_requests/12/notes/42/award_emoji"
	awards := []map[string]any{}
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET /api/v4/user":
			fmt.Fprint(w, `{"username":"kim"}`)
		case "GET " + path:
			_ = json.NewEncoder(w).Encode(awards)
		case "POST " + path:
			awards = append(awards, map[string]any{"id": 5, "name": "rocket", "user": map[string]any{"username": "kim"}})
			w.WriteHeader(http.StatusCreated)
			fmt.Fprint(w, `{}`)
		case "DELETE " + path + "/5":
			awards = nil
			w.WriteHeader(http.StatusNoContent)
		default:
			t.Errorf("unexpected GitLab request: %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	})
	if list, err := ReactToComment(ctx, "team/service", 12, "42", "add", "rocket"); err != nil || len(list) != 1 || !list[0].Mine {
		t.Fatal(list, err)
	}
	if list, err := ReactToComment(ctx, "team/service", 12, "42", "remove", "rocket"); err != nil || len(list) != 0 {
		t.Fatal(list, err)
	}
	for _, comment := range []string{"", "0", "42/../43"} {
		if _, err := ReactToComment(ctx, "team/service", 12, comment, "add", "rocket"); err == nil {
			t.Fatal("accepted", comment)
		}
	}
}
