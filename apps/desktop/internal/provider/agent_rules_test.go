package provider

import (
	"path/filepath"
	"slices"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestAgentRulesReachProviders(t *testing.T) {
	for _, mode := range []string{"full-access", "auto", "ask", "own"} {
		params := map[string]any{}
		applyCodexPolicy(params, mode, true, true)
		if params["approvalPolicy"] != "untrusted" || params["approvalsReviewer"] != "user" {
			t.Errorf("%s: %v", mode, params)
		}
	}
	params := map[string]any{}
	applyCodexPolicy(params, "plan", true, true)
	if params["approvalPolicy"] != "never" {
		t.Errorf("plan: %v", params)
	}
	cfg := SessionConfig{ProviderID: "claude", ProjectRoot: "/w", Permissions: model.PermissionSettings{Rules: []model.PermissionRule{
		{Tool: "Bash", Pattern: "git push", Action: "deny", Scope: "all", Source: model.UserRule},
		{Tool: "Write", Pattern: ".env", Action: "deny", Scope: "project", Project: "/w", Source: model.UserRule},
		{Tool: "Write", Pattern: "other", Action: "deny", Scope: "project", Project: "/x", Source: model.UserRule},
	}}}
	_, denied := claudeToolRules(cfg)
	for _, want := range []string{"Bash(git push)", "Bash(git push *)", "Edit(**/.env)", "Edit(**/.env/**)"} {
		if !slices.Contains(denied, want) {
			t.Errorf("missing %s in %v", want, denied)
		}
	}
	if len(denied) != 4 {
		t.Errorf("unexpected rules: %v", denied)
	}
}

func TestCodexFileApprovalNamesChangedFiles(t *testing.T) {
	root := t.TempDir()
	for _, tc := range []struct{ method, thread string }{{"item/started", "thread"}, {"item/fileChange/patchUpdated", "thread"}, {"item/started", "child"}} {
		sink := newRecordingSink()
		s := codexTerminalSession(sink)
		s.cfg.Workspace = root
		changes := []any{
			map[string]any{"path": filepath.Join(root, "main.go"), "diff": "", "kind": map[string]any{"type": "update", "move_path": filepath.Join(root, ".env")}},
			map[string]any{"path": "/outside/secret", "diff": "", "kind": map[string]any{"type": "add"}},
		}
		params := map[string]any{"threadId": tc.thread, "turnId": "remote-turn", "itemId": "patch", "changes": changes}
		if tc.method == "item/started" {
			params = map[string]any{"threadId": tc.thread, "turnId": "remote-turn", "item": map[string]any{"type": "fileChange", "id": "patch", "status": "inProgress", "changes": changes}}
		}
		s.handleNotification(codexNote(tc.method, params))
		s.handleServerRequest(rpcEnvelope{ID: rawJSON(7), Method: "item/fileChange/requestApproval", Params: rawJSON(map[string]any{"threadId": tc.thread, "turnId": "remote-turn", "itemId": "patch"})})
		sink.mu.Lock()
		approvals := slices.Clone(sink.approvals)
		sink.mu.Unlock()
		if len(approvals) != 1 || !slices.Equal(approvals[0].Paths, []string{"main.go", ".env", "/outside/secret"}) || slices.Contains(approvals[0].Options, "always") {
			t.Fatalf("%s in %s: %+v", tc.method, tc.thread, approvals)
		}
	}
}

func TestClaudeModeCovers(t *testing.T) {
	for _, tc := range []struct {
		requested, running string
		want               bool
	}{{"ask", "full-access", false}, {"plan", "ask", false}, {"accept-edits", "auto", false}, {"own", "full-access", false}, {"ask", "own", false}, {"own", "own", true}, {"full-access", "ask", true}, {"ask", "plan", true}, {"ask", "", true}} {
		if got := claudeModeCovers(tc.requested, tc.running); got != tc.want {
			t.Errorf("%s over %s = %v", tc.requested, tc.running, got)
		}
	}
}
