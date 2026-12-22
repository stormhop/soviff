package provider

import (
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
