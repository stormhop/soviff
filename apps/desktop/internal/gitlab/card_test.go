package gitlab

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
)

type cardServer struct {
	mu     sync.Mutex
	awards []map[string]any
	puts   []map[string]any
	broken bool
}

func (s *cardServer) serve(t *testing.T) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		reply := func(value any) { _ = json.NewEncoder(w).Encode(value) }
		person := func(id int, name string) map[string]any {
			return map[string]any{"id": id, "username": name, "name": strings.ToUpper(name), "avatar_url": "/uploads/" + name}
		}
		mr := map[string]any{
			"iid": 12, "state": "opened", "sha": strings.Repeat("a", 40), "source_branch": "16.10.x/EFA-1",
			"web_url": "https://" + r.Host + "/org/repo/-/merge_requests/12", "source_project_id": 7, "target_project_id": 7,
			"detailed_merge_status": "not_approved", "user": map[string]any{"can_merge": false},
			"time_stats":    map[string]any{"time_estimate": 7200, "total_time_spent": 3600},
			"head_pipeline": map[string]any{"id": 505963, "status": "success", "sha": strings.Repeat("6", 40), "ref": "refs/merge-requests/12/head", "project_id": 7, "updated_at": "2026-12-25T10:00:00Z", "web_url": "https://" + r.Host + "/org/repo/-/pipelines/505963"},
		}
		key := r.Method + " " + r.URL.Path
		switch {
		case key == "GET "+labelsMRPath:
			reply(mr)
		case key == "PUT "+labelsMRPath:
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			s.puts = append(s.puts, body)
			mr["reviewers"] = []any{person(5, "lee")}
			reply(mr)
		case key == "GET /api/v4/user":
			reply(person(1, "me"))
		case key == "GET /api/v4/users":
			if r.URL.Query().Get("username") == "lee" {
				reply([]any{person(5, "lee")})
			} else {
				reply([]any{})
			}
		case s.broken:
			http.Error(w, "missing", http.StatusNotFound)
		case key == "GET "+labelsMRPath+"/award_emoji":
			reply(s.awards)
		case key == "POST "+labelsMRPath+"/award_emoji":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			s.awards = append(s.awards, map[string]any{"id": 90 + len(s.awards), "name": body["name"], "user": person(1, "me")})
			w.WriteHeader(http.StatusCreated)
			reply(s.awards[len(s.awards)-1])
		case strings.HasPrefix(key, "DELETE "+labelsMRPath+"/award_emoji/"):
			s.awards = slices.DeleteFunc(s.awards, func(a map[string]any) bool { return strings.HasSuffix(key, "/"+fmt.Sprint(a["id"])) })
			w.WriteHeader(http.StatusNoContent)
		case key == "GET "+labelsMRPath+"/participants":
			reply([]any{person(1, "me"), person(5, "lee")})
		case key == "GET "+labelsMRPath+"/closes_issues":
			reply([]any{map[string]any{"iid": 3, "title": "Bug", "state": "opened", "web_url": "https://x/3", "references": map[string]string{"relative": "#3"}}})
		case key == "GET "+labelsMRPath+"/related_issues":
			reply([]any{map[string]any{"iid": 3, "title": "Bug", "web_url": "https://x/3"}, map[string]any{"iid": 4, "title": "Task", "state": "closed", "web_url": "https://x/4"}})
		case key == "GET /api/v4/projects/7/pipelines/505963/jobs":
			job := func(id int, stage, name, status string, optional bool) map[string]any {
				return map[string]any{"id": id, "stage": stage, "name": name, "status": status, "allow_failure": optional, "web_url": fmt.Sprintf("https://%s/org/repo/-/jobs/%d", r.Host, id)}
			}
			built := job(1, "build", "compile", "success", false)
			built["artifacts_file"] = map[string]any{"filename": "artifacts.zip", "size": 2048}
			reply([]any{job(5, "deploy", "ship", "manual", false), job(4, "test", "lint", "failed", true), job(3, "test", "unit", "success", false), job(2, "test", "unit", "failed", false), built})
		case key == "POST /api/graphql":
			body, _ := io.ReadAll(r.Body)
			if strings.Contains(string(body), "mergeabilityChecks") {
				fmt.Fprint(w, `{"data":{"project":{"mergeRequest":{"mergeabilityChecks":[{"identifier":"NOT_APPROVED","status":"FAILED"},{"identifier":"CONFLICT","status":"SUCCESS"},{"identifier":"LOCKED_PATHS","status":"INACTIVE"}]}}}}`)
				return
			}
			fmt.Fprint(w, `{"data":{"project":{"mergeRequest":{"assignees":{"nodes":[{"username":"me","name":"ME","mergeRequestInteraction":{"canMerge":false,"reviewState":null,"approved":false}}]},"reviewers":{"nodes":[{"username":"lee","name":"LEE","mergeRequestInteraction":{"canMerge":true,"reviewState":"REQUESTED_CHANGES","approved":false}}]}}}}}`)
		default:
			t.Errorf("unexpected GitLab request: %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	}
}

func TestMergeCardCollectsTheWholeSidebar(t *testing.T) {
	server := &cardServer{awards: []map[string]any{
		{"id": 1, "name": "thumbsup", "user": map[string]any{"username": "lee", "name": "Lee"}},
		{"id": 2, "name": "thumbsup", "user": map[string]any{"username": "me", "name": "Me"}},
	}}
	ctx, host := labelServer(t, server.serve(t))
	card, err := ReadMergeCard(ctx, "org/repo", 12)
	if err != nil {
		t.Fatal(err)
	}
	if len(card.Unavailable) != 0 || card.Me != "me" || !slices.Equal(card.Participants, []string{"me", "lee"}) {
		t.Fatalf("card = %+v", card)
	}
	if len(card.Reactions) != 1 || !card.Reactions[0].Mine || !slices.Equal(card.Reactions[0].Users, []string{"Lee", "Me"}) {
		t.Fatalf("reactions = %+v", card.Reactions)
	}
	me, lee := card.Members["me"], card.Members["lee"]
	if me.CanMerge == nil || *me.CanMerge || lee.CanMerge == nil || !*lee.CanMerge || lee.Review != "requested_changes" || lee.AvatarURL == "" {
		t.Fatalf("members = %+v", card.Members)
	}
	if card.Merge.Status != "not_approved" || card.Merge.Allowed || !slices.Equal(card.Merge.Checks, []MergeCheck{{"not_approved", "failed"}, {"conflict", "success"}}) {
		t.Fatalf("merge = %+v", card.Merge)
	}
	if card.Estimate != 7200 || card.Spent != 3600 || len(card.Issues) != 2 || !card.Issues[0].Closes || card.Issues[1].Closes || card.Issues[1].ID != "#4" {
		t.Fatalf("issues = %+v", card.Issues)
	}
	pipeline := card.Pipeline
	if pipeline == nil || pipeline.ID != 505963 || pipeline.Ref != "16.10.x/EFA-1" {
		t.Fatalf("pipeline = %+v", pipeline)
	}
	if !slices.Equal(pipeline.Stages, []CardStage{{"build", "success", 1}, {"test", "warning", 2}, {"deploy", "manual", 1}}) {
		t.Fatalf("stages = %+v", pipeline.Stages)
	}
	if !slices.Equal(pipeline.Artifacts, []CardArtifact{{"compile", 2048, "https://" + host + "/org/repo/-/jobs/1/artifacts/download"}}) {
		t.Fatalf("artifacts = %+v", pipeline.Artifacts)
	}
}

func TestMergeCardSurvivesMissingFeatures(t *testing.T) {
	ctx, _ := labelServer(t, (&cardServer{broken: true}).serve(t))
	card, err := ReadMergeCard(ctx, "org/repo", 12)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(card.Unavailable, []string{"reactions", "participants", "issues", "members", "checks", "pipeline"}) || card.Merge.Status != "not_approved" || card.Pipeline == nil {
		t.Fatalf("card = %+v", card)
	}
}

func TestChangeReactionTouchesOnlyOwnAward(t *testing.T) {
	server := &cardServer{awards: []map[string]any{{"id": 1, "name": "thumbsup", "user": map[string]any{"username": "lee"}}}}
	ctx, _ := labelServer(t, server.serve(t))
	change := func(action string) []Reaction {
		t.Helper()
		list, err := ChangeReaction(ctx, "org/repo", 12, action, "thumbsup")
		if err != nil {
			t.Fatal(err)
		}
		return list
	}
	if got := change("remove"); len(got) != 1 || got[0].Mine || len(server.awards) != 1 {
		t.Fatalf("removed another person's reaction: %+v", got)
	}
	if got := change("add"); !got[0].Mine || len(got[0].Users) != 2 {
		t.Fatalf("added = %+v", got)
	}
	if change("add"); len(server.awards) != 2 {
		t.Fatal("the reaction was added twice")
	}
	if got := change("remove"); got[0].Mine || len(got[0].Users) != 1 {
		t.Fatalf("removed = %+v", got)
	}
	if _, err := ChangeReaction(ctx, "org/repo", 12, "add", "../x"); err == nil {
		t.Fatal("accepted an invalid reaction name")
	}
}

func TestChangePeopleSendsUserIDs(t *testing.T) {
	server := &cardServer{}
	ctx, _ := labelServer(t, server.serve(t))
	task, err := ChangePeople(ctx, "org/repo", 12, "reviewer", []string{"@lee"})
	if err != nil || !slices.Equal(task.Reviewers, []string{"lee"}) || server.puts[0]["reviewer_ids"] != "5" {
		t.Fatalf("task = %+v, puts = %+v, err = %v", task, server.puts, err)
	}
	if _, err := ChangePeople(ctx, "org/repo", 12, "assignee", nil); err != nil || server.puts[1]["assignee_ids"] != "0" {
		t.Fatalf("puts = %+v, err = %v", server.puts, err)
	}
	if _, err := ChangePeople(ctx, "org/repo", 12, "assignee", []string{"ghost"}); err == nil || len(server.puts) != 2 {
		t.Fatal("accepted an unknown user")
	}
}
