package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/jira"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

type rulesAdapter struct {
	checkpointTestAdapter
	mu        sync.Mutex
	guarded   bool
	decisions map[string]string
}

type rulesSession struct {
	checkpointTestSession
	adapter *rulesAdapter
	sink    provider.Sink
}

func (a *rulesAdapter) Open(_ context.Context, cfg provider.SessionConfig, sink provider.Sink) (provider.Session, error) {
	a.guarded = cfg.Guarded
	return &rulesSession{adapter: a, sink: sink}, nil
}

func (s *rulesSession) SendTurn(_ context.Context, in provider.TurnInput) error {
	for id, command := range map[string]string{"allowed": "git status", "blocked": "cd . && git push origin main"} {
		s.sink.ApprovalRequested(model.Approval{ID: id, TurnID: in.TurnID, Kind: "command", Tool: "Bash", Command: command, Status: "pending"})
	}
	s.sink.ApprovalRequested(model.Approval{ID: "file", TurnID: in.TurnID, Kind: "file_change", Tool: "Write", Paths: []string{"ok.txt", "config/.env"}, Status: "pending"})
	return nil
}

func (s *rulesSession) RespondApproval(id string, d provider.Decision) error {
	s.adapter.mu.Lock()
	defer s.adapter.mu.Unlock()
	s.adapter.decisions[id] = d.Action
	return nil
}

func TestAgentRulesApplyInFullAccess(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	adapter := &rulesAdapter{decisions: map[string]string{}}
	h.adapters["fake"] = adapter
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: testcli.Placeholder()}}}); err != nil {
		t.Fatal(err)
	}
	rules := []model.PermissionRule{
		{Tool: "Bash", Pattern: "git push", Action: "deny", Scope: "all", Source: model.UserRule},
		{Tool: "Write", Pattern: ".env", Action: "deny", Scope: "all", Source: model.UserRule},
	}
	if _, err := (&API{Harness: h}).SetSettings(rawMessage(map[string]any{"permissions": map[string]any{"rules": rules}})); err != nil {
		t.Fatal(err)
	}
	started, err := h.SendThread(ThreadSendRequest{Repo: repo(t), Provider: "fake", Prompt: "ship it", Settings: model.TurnSettings{Mode: "full-access"}})
	if err != nil {
		t.Fatal(err)
	}
	snap := waitThread(t, h, started.Thread.ID)
	adapter.mu.Lock()
	defer adapter.mu.Unlock()
	if !adapter.guarded || adapter.decisions["allowed"] != "allow" || adapter.decisions["blocked"] != "deny" || adapter.decisions["file"] != "deny" {
		t.Fatalf("guarded=%v decisions=%v", adapter.guarded, adapter.decisions)
	}
	if len(snap.Approvals) != 2 {
		t.Fatalf("only blocked actions should be recorded: %+v", snap.Approvals)
	}
}

func TestAgentRulesKeepAntigravityAskingInFullAccess(t *testing.T) {
	const skip = "--dangerously-skip-permissions"
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	folder, err := Root(repo(t))
	if err != nil {
		t.Fatal(err)
	}
	thread := model.Thread{ID: "t", Repo: folder, Settings: model.TurnSettings{Mode: "full-access"}}
	if _, _, err := h.db.CreateThread(thread); err != nil {
		t.Fatal(err)
	}
	args := func(extra ...string) []string {
		t.Helper()
		h.mu.Lock()
		defer h.mu.Unlock()
		cfg, err := h.sessionConfigFor(thread, Provider{ID: "antigravity", Kind: "acp", Binary: testcli.Placeholder(), Args: []string{"acp"}, ExtraArgs: extra})
		if err != nil {
			t.Fatal(err)
		}
		return cfg.Args
	}
	project := workspaces.Project(folder, "git", time.Now())
	project.AgentTrust = "trusted"
	if err := h.db.AddProject(project); err != nil {
		t.Fatal(err)
	}
	if got := args(); !slices.Contains(got, skip) {
		t.Fatalf("full access without rules = %v", got)
	}
	rules := []model.PermissionRule{{Tool: "Bash", Pattern: "git push", Action: "deny", Scope: "all", Source: model.UserRule}}
	if _, err := (&API{Harness: h}).SetSettings(rawMessage(map[string]any{"permissions": map[string]any{"rules": rules}})); err != nil {
		t.Fatal(err)
	}
	if got := args(skip); slices.Contains(got, skip) {
		t.Fatalf("full access with rules = %v", got)
	}
}

func TestJiraCommands(t *testing.T) {
	var transition string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == "POST" {
			var body struct{ Transition struct{ ID string } }
			_ = json.NewDecoder(r.Body).Decode(&body)
			transition = body.Transition.ID
			w.WriteHeader(http.StatusNoContent)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"transitions": []any{map[string]any{"id": "31", "name": "Review it", "to": map[string]any{"name": "In Review"}}}})
	}))
	defer server.Close()
	client := jira.Client{Client: tracker.Client{URL: server.URL, HTTP: server.Client()}, BrowseURL: server.URL}
	if _, err := runJiraCommand(t.Context(), client, "show", orchestration.Flags{"key": "../APP-1"}); err == nil {
		t.Fatal("invalid key accepted")
	}
	if _, err := runJiraCommand(t.Context(), client, "move", orchestration.Flags{"key": "app-1", "status": "Done"}); err == nil {
		t.Fatal("unavailable status accepted")
	}
	if _, err := runJiraCommand(t.Context(), client, "move", orchestration.Flags{"key": "app-1", "status": "in review"}); err != nil || transition != "31" {
		t.Fatal(transition, err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	if _, err := h.cliJira(t.Context(), "missing", "comment", orchestration.Flags{"key": "APP-1", "body": "x"}); err == nil {
		t.Fatal("Jira needs a chat in a project")
	}
}
