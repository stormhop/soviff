package gitlab

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestIssueDiscussionAndReactions(t *testing.T) {
	const base = "/api/v4/projects/org/repo/issues/9"
	issue := []map[string]any{{"id": 1, "name": "tada", "user": map[string]any{"username": "lee", "name": "Lee"}}}
	note := []map[string]any{}
	graph := true
	ctx, _ := labelServer(t, func(w http.ResponseWriter, r *http.Request) {
		reply := func(value any) { _ = json.NewEncoder(w).Encode(value) }
		add := func(list *[]map[string]any) {
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			*list = append(*list, map[string]any{"id": 40, "name": body["name"], "user": map[string]any{"username": "me", "name": "Me"}})
			w.WriteHeader(http.StatusCreated)
			reply(map[string]any{"id": 40})
		}
		switch key := r.Method + " " + r.URL.Path; key {
		case "GET /api/v4/user":
			reply(map[string]any{"username": "me"})
		case "GET " + base + "/notes":
			reply([]any{
				map[string]any{"id": 72, "body": "Newer", "author": map[string]any{"username": "lee", "name": "Lee"}},
				map[string]any{"id": 71, "body": "changed the label", "system": true},
				map[string]any{"id": 70, "body": "Older", "author": map[string]any{"username": "me"}},
			})
		case "GET " + base + "/award_emoji":
			reply(issue)
		case "POST " + base + "/award_emoji":
			add(&issue)
		case "GET " + base + "/notes/70/award_emoji":
			reply(note)
		case "POST " + base + "/notes/70/award_emoji":
			add(&note)
		case "DELETE " + base + "/notes/70/award_emoji/40":
			note = nil
			w.WriteHeader(http.StatusNoContent)
		case "POST /api/graphql":
			body, _ := io.ReadAll(r.Body)
			if !strings.Contains(string(body), "awardEmoji") || !graph {
				fmt.Fprint(w, `{"errors":[{"message":"Field 'awardEmoji' doesn't exist"}]}`)
				return
			}
			fmt.Fprint(w, `{"data":{"project":{"issue":{"notes":{"nodes":[{"id":"gid://gitlab/Note/72","awardEmoji":{"nodes":[{"name":"heart","user":{"username":"me","name":"Me"}}]}},{"id":"gid://gitlab/DiscussionNote/70","awardEmoji":{"nodes":[]}}]}}}}}`)
		default:
			t.Errorf("unexpected request %s", key)
			http.NotFound(w, r)
		}
	})
	got, err := ReadIssueDiscussion(ctx, "org/repo", 9)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Comments) != 2 || got.Comments[0].Body != "Older" || got.Comments[1].Reactions == nil || !(*got.Comments[1].Reactions)[0].Mine || len(*got.Comments[0].Reactions) != 0 || got.Reactions[0].Count != 1 || got.Reactions[0].Mine {
		t.Fatalf("discussion = %+v", got)
	}
	graph = false
	if got, err = ReadIssueDiscussion(ctx, "org/repo", 9); err != nil || len(got.Comments) != 2 || got.Comments[0].Reactions != nil {
		t.Fatalf("without comment reactions = %+v, %v", got, err)
	}
	if list, err := ReactToIssue(ctx, "org/repo", 9, "", "add", "tada"); err != nil || len(list) != 1 || list[0].Count != 2 || !list[0].Mine {
		t.Fatalf("issue reaction = %+v, %v", list, err)
	}
	if list, err := ReactToIssue(ctx, "org/repo", 9, "70", "add", "eyes"); err != nil || len(list) != 1 || !list[0].Mine {
		t.Fatalf("comment reaction = %+v, %v", list, err)
	}
	if list, err := ReactToIssue(ctx, "org/repo", 9, "70", "remove", "eyes"); err != nil || len(list) != 0 {
		t.Fatalf("removed reaction = %+v, %v", list, err)
	}
	for _, bad := range [][3]string{{"70/../71", "add", "eyes"}, {"", "add", "../x"}, {"", "toggle", "eyes"}} {
		if _, err := ReactToIssue(ctx, "org/repo", 9, bad[0], bad[1], bad[2]); err == nil {
			t.Fatal("accepted", bad)
		}
	}
}
