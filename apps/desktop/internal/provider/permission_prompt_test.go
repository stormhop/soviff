package provider

import (
	"bytes"
	"encoding/json"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

type capturePromptSink struct {
	mu        sync.Mutex
	approvals []model.Approval
	resolved  []string
	ch        chan model.Approval
}

func (s *capturePromptSink) RemoteID(string)                      {}
func (s *capturePromptSink) ItemStarted(model.Item)               {}
func (s *capturePromptSink) ItemDelta(string, string, string)     {}
func (s *capturePromptSink) ItemCompleted(model.Item)             {}
func (s *capturePromptSink) UsageUpdated(string, model.Usage)     {}
func (s *capturePromptSink) Error(string, string, string, string) {}
func (s *capturePromptSink) ApprovalRequested(a model.Approval) {
	s.mu.Lock()
	s.approvals = append(s.approvals, a)
	s.mu.Unlock()
	if s.ch != nil {
		s.ch <- a
	}
}
func (s *capturePromptSink) ApprovalResolved(id, decision string) {
	s.mu.Lock()
	s.resolved = append(s.resolved, id+":"+decision)
	s.mu.Unlock()
}

func TestPermissionPromptStructuredQuestionAndPlanReview(t *testing.T) {
	sink := &capturePromptSink{ch: make(chan model.Approval, 4)}
	sess := &claudeSession{
		cfg:       SessionConfig{ThreadID: "th-1", Workspace: "/tmp/ws"},
		turnID:    "turn-1",
		sink:      sink,
		approvals: map[string]chan Decision{},
		prompted:  map[claudePermission]int{},
	}
	srv, err := startPermissionPrompt(sess)
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	t.Run("ask user question person only with structured answers", func(t *testing.T) {
		body := map[string]any{
			"tool_name": "AskUserQuestion",
			"tool_input": map[string]any{
				"questions": []map[string]any{
					{
						"header":      "Storage",
						"question":    "Which database?",
						"multiSelect": false,
						"options": []map[string]any{
							{"label": "SQLite", "description": "Local file"},
							{"label": "Postgres", "description": "Server"},
						},
					},
				},
			},
		}
		raw, _ := json.Marshal(body)
		respCh := make(chan *http.Response, 1)
		errCh := make(chan error, 1)
		go func() {
			req, _ := http.NewRequest(http.MethodPost, "http://"+srv.address+"/permission", bytes.NewReader(raw))
			req.Header.Set("Authorization", "Bearer "+srv.token)
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				errCh <- err
				return
			}
			respCh <- resp
		}()

		var ap model.Approval
		select {
		case ap = <-sink.ch:
		case <-time.After(2 * time.Second):
			t.Fatal("timed out waiting for question approval")
		}
		if ap.Kind != "question" || !ap.PersonOnly {
			t.Fatalf("unexpected question approval: kind=%q personOnly=%v", ap.Kind, ap.PersonOnly)
		}
		if len(ap.Questions) != 1 || len(ap.Questions[0].Options) != 2 {
			t.Fatalf("expected 1 question with 2 options, got %+v", ap.Questions)
		}
		if err := sess.RespondApproval(ap.ID, Decision{
			Action: "allow",
			Answers: []model.QuestionAnswer{
				{QuestionID: ap.Questions[0].ID, OptionIDs: []string{ap.Questions[0].Options[0].ID}},
			},
		}); err != nil {
			t.Fatal(err)
		}
		select {
		case err := <-errCh:
			t.Fatal(err)
		case resp := <-respCh:
			defer resp.Body.Close()
			var out map[string]any
			if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
				t.Fatal(err)
			}
			if out["behavior"] != "allow" {
				t.Fatalf("expected allow response, got %+v", out)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("timed out waiting for HTTP response")
		}
	})

	t.Run("exit plan mode review with feedback", func(t *testing.T) {
		body := map[string]any{
			"tool_name": "ExitPlanMode",
			"tool_input": map[string]any{
				"plan": "# Plan\n1. Do A\n2. Do B",
			},
		}
		raw, _ := json.Marshal(body)
		respCh := make(chan *http.Response, 1)
		errCh := make(chan error, 1)
		go func() {
			req, _ := http.NewRequest(http.MethodPost, "http://"+srv.address+"/permission", bytes.NewReader(raw))
			req.Header.Set("Authorization", "Bearer "+srv.token)
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				errCh <- err
				return
			}
			respCh <- resp
		}()

		var ap model.Approval
		select {
		case ap = <-sink.ch:
		case <-time.After(2 * time.Second):
			t.Fatal("timed out waiting for plan approval")
		}
		if ap.Kind != "plan" || !ap.PersonOnly || ap.Subject == nil || ap.Subject.Text == "" {
			t.Fatalf("unexpected plan approval: %+v", ap)
		}
		if err := sess.RespondApproval(ap.ID, Decision{
			Action:   "deny",
			Feedback: "Please split step 2",
		}); err != nil {
			t.Fatal(err)
		}
		select {
		case err := <-errCh:
			t.Fatal(err)
		case resp := <-respCh:
			defer resp.Body.Close()
			var out map[string]any
			if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
				t.Fatal(err)
			}
			if out["behavior"] != "deny" || out["message"] != "Please split step 2" {
				t.Fatalf("unexpected plan deny response: %+v", out)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("timed out waiting for HTTP response")
		}
	})
}
