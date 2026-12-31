package provider

import (
	"slices"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestSharedChatFolders(t *testing.T) {
	cfg := SessionConfig{ProviderID: "claude", Workspace: "/tasks/refunds", ProjectRoot: "/tasks/refunds",
		Folders: []SessionFolder{{Path: "/tasks/refunds/billing", Project: "/src/billing"}, {Path: "/other/orders", Project: "/src/orders"}},
		Permissions: model.PermissionSettings{Rules: []model.PermissionRule{
			{Source: model.UserRule, Action: "deny", Tool: "Edit", Pattern: "config/secret.yaml", Scope: "project", Project: "/src/billing"},
			{Source: model.UserRule, Action: "deny", Tool: "Edit", Pattern: "*.key", Scope: "project", Project: "/src/orders"},
			{Source: model.UserRule, Action: "deny", Tool: "Bash", Pattern: "make deploy", Scope: "project", Project: "/src/orders"},
		}}}
	if outside := cfg.outsideFolders(); !slices.Equal(outside, []string{"/other/orders"}) {
		t.Fatalf("outside %v", outside)
	}
	_, denied := claudeToolRules(cfg)
	for _, rule := range []string{"Edit(//tasks/refunds/billing/config/secret.yaml)", "Edit(//other/orders/**/*.key)", "Bash(make deploy)"} {
		if !slices.Contains(denied, rule) {
			t.Fatalf("missing %s in %v", rule, denied)
		}
	}
}
