package api

import (
	"encoding/json"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestSettingsReplaceListEntries(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h}
	set := func(patch string) AppSettings {
		t.Helper()
		settings, err := a.SetSettings(json.RawMessage(patch))
		if err != nil {
			t.Fatal(err)
		}
		return settings
	}
	set(`{"mcpServers":[{"name":"one","command":"a","env":{"TOKEN":"secret","KEEP":"1"},"enabled":true},{"name":"two","command":"b","enabled":true}]}`)
	if env := set(`{"mcpServers":[{"name":"one","command":"a","env":{"KEEP":"1"},"enabled":true},{"name":"two","command":"b","enabled":true}]}`).MCPServers[0].Env; len(env) != 1 || env["KEEP"] != "1" {
		t.Fatalf("removed variable came back: %v", env)
	}
	servers := set(`{"mcpServers":[{"name":"two","command":"b","enabled":true}]}`).MCPServers
	if len(servers) != 1 || len(servers[0].Env) != 0 {
		t.Fatalf("server inherited another environment: %+v", servers)
	}
	set(`{"permissions":{"rules":[{"pattern":"git status","tool":"Bash","action":"allow","scope":"project","project":"/p","provider":"claude","source":"always"}]}}`)
	rules := set(`{"permissions":{"rules":[{"pattern":"rm","tool":"Bash","action":"deny","scope":"all","source":"user"},{"pattern":"git status","tool":"Bash","action":"allow","scope":"project","project":"/p","provider":"claude","source":"always"}]}}`).Permissions
	if len(rules.Rules) != 2 || rules.Rules[0].Provider != "" || rules.Rules[0].Project != "" || len(rules.UserRules("codex", "/other")) != 1 {
		t.Fatalf("rule inherited another scope: %+v", rules.Rules)
	}
	if kept := set(`{"permissions":{"allowedTools":["Read"]}}`).Permissions.Rules; len(kept) != 2 {
		t.Fatalf("unrelated patch dropped rules: %+v", kept)
	}
	if left := set(`{"permissions":{"rules":[]}}`).Permissions.Rules; len(left) != 0 {
		t.Fatalf("rules were not cleared: %+v", left)
	}
}

func TestAlwaysAllowNotifiesSettings(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread, _, err := h.db.CreateLegacyThread(model.Thread{ID: "always", Repo: repo(t), Provider: "claude"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.db.RequestApproval(model.Approval{ID: "ask", ThreadID: thread.ID, Kind: "command", Tool: "Bash", Command: "git status"}); err != nil {
		t.Fatal(err)
	}
	events, stop := h.db.Hub().Subscribe(64)
	defer stop()
	if _, err := h.RespondApproval("ask", "always"); err != nil {
		t.Fatal(err)
	}
	notified := false
	for len(events) > 0 {
		notified = (<-events).Type == model.EventSettingsUpdated || notified
	}
	if !notified || len(h.currentAppSettings().Permissions.Rules) != 1 {
		t.Fatalf("notified=%v rules=%+v", notified, h.currentAppSettings().Permissions.Rules)
	}
}
