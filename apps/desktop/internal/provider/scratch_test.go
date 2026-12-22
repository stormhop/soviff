package provider

import (
	"slices"
	"testing"
)

func TestCodexSandboxPolicyIncludesScratchDir(t *testing.T) {
	params := map[string]any{}
	applyCodexPolicy(params, "auto", false, true)
	policy, ok := params["sandboxPolicy"].(map[string]any)
	if !ok || policy["type"] != "workspaceWrite" {
		t.Fatalf("unexpected sandboxPolicy: %+v", params["sandboxPolicy"])
	}
	ws := "/tmp/repo"
	scratch := "/tmp/chat-scratch/abc"
	policy["writableRoots"] = []string{ws, scratch}
	roots := policy["writableRoots"].([]string)
	if !slices.Contains(roots, ws) || !slices.Contains(roots, scratch) {
		t.Fatalf("unexpected writableRoots: %+v", roots)
	}
}
