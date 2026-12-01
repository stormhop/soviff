package provider

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func TestClaudeBuildsPermissionAndMCPArguments(t *testing.T) {
	workspace := t.TempDir()
	argsPath := filepath.Join(t.TempDir(), "args.txt")
	mcpPath := filepath.Join(t.TempDir(), "mcp.json")
	binary := filepath.Join(t.TempDir(), "claude")
	script := "#!/bin/sh\n" +
		"previous=\n" +
		"for arg in \"$@\"; do\n" +
		"  printf '%s\\n' \"$arg\" >> \"$ARGS_FILE\"\n" +
		"  if [ \"$previous\" = '--mcp-config' ]; then /bin/cat \"$arg\" > \"$MCP_CAPTURE_FILE\"; fi\n" +
		"  previous=\"$arg\"\n" +
		"done\nIFS= read -r frame\n" +
		"printf '%s\\n' '{\"type\":\"result\",\"result\":\"ok\"}'\n"
	if err := os.WriteFile(binary, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	session := &claudeSession{
		cfg: SessionConfig{
			ThreadID:     "thread",
			Workspace:    workspace,
			ProviderID:   "claude",
			ProviderName: "Claude",
			Kind:         "claude",
			ProjectRoot:  workspace,
			Binary:       binary,
			HelperBinary: "/opt/hunklo/hunklo",
			Env:          []string{"PATH=/usr/bin:/bin", "ARGS_FILE=" + argsPath, "MCP_CAPTURE_FILE=" + mcpPath},
			Permissions: model.PermissionSettings{
				AllowedTools:    []string{"Read"},
				DisallowedTools: []string{"Bash"},
				Rules: []model.PermissionRule{
					{Pattern: "go test ./...", Tool: "Bash", Action: "allow", Scope: "project", Project: workspace, Provider: "claude"},
					{Pattern: "rm -rf *", Tool: "Bash", Action: "deny", Scope: "project", Project: workspace, Provider: "claude"},
				},
			},
			MCPServers: []model.MCPServer{
				{Name: "enabled", Command: "node", Args: []string{"server.js", "--stdio"}, Env: map[string]string{"TOKEN": "value"}, Enabled: true},
				{Name: "disabled", Command: "unused", Enabled: false},
			},
		},
		sink: newRecordingSink(),
	}
	defer session.Close()
	if err := session.SendTurn(context.Background(), TurnInput{TurnID: "turn", Prompt: "Inspect settings", Settings: model.TurnSettings{Mode: "ask"}}); err != nil {
		t.Fatal(err)
	}
	argsData, err := os.ReadFile(argsPath)
	if err != nil {
		t.Fatal(err)
	}
	args := strings.Split(strings.TrimSpace(string(argsData)), "\n")
	containsPair := func(flag, value string) bool {
		for i := 0; i+1 < len(args); i++ {
			if args[i] == flag && args[i+1] == value {
				return true
			}
		}
		return false
	}
	if !containsPair("--allowedTools", "Read,Bash(go test ./...)") {
		t.Fatalf("Claude allowed tools argument missing: %#v", args)
	}
	if !containsPair("--disallowedTools", "Bash,Bash(rm -rf *)") {
		t.Fatalf("Claude disallowed tools argument missing: %#v", args)
	}
	if !containsPair("--permission-prompt-tool", "mcp__hunklo_permission__approve") {
		t.Fatalf("Claude permission prompt tool argument missing: %#v", args)
	}
	configIndex := slices.Index(args, "--mcp-config")
	if configIndex < 0 || configIndex+1 >= len(args) {
		t.Fatalf("Claude MCP config argument missing: %#v", args)
	}
	config, err := os.ReadFile(mcpPath)
	if err != nil {
		t.Fatal(err)
	}
	var decoded struct {
		Servers map[string]struct {
			Command string            `json:"command"`
			Args    []string          `json:"args"`
			Env     map[string]string `json:"env"`
		} `json:"mcpServers"`
	}
	if err := json.Unmarshal(config, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.Servers["enabled"].Command != "node" || !slices.Equal(decoded.Servers["enabled"].Args, []string{"server.js", "--stdio"}) || decoded.Servers["enabled"].Env["TOKEN"] != "value" {
		t.Fatalf("enabled MCP server was not passed through: %s", config)
	}
	if _, ok := decoded.Servers["disabled"]; ok {
		t.Fatalf("disabled MCP server was included: %s", config)
	}
	if decoded.Servers["hunklo_permission"].Command != "/opt/hunklo/hunklo" {
		t.Fatalf("permission bridge was not included in MCP config: %s", config)
	}
}

func TestCodexMCPOverridesBuildCLIConfigArguments(t *testing.T) {
	servers := []model.MCPServer{
		{Name: "local tools", Command: "node", Args: []string{"server.js", "--stdio", ""}, Env: map[string]string{"Z": "last", "A": "first"}, Enabled: true},
		{Name: "disabled", Command: "unused", Enabled: false},
	}
	got := codexMCPOverrides(servers)
	want := []string{
		`mcp_servers."local tools".command="node"`,
		`mcp_servers."local tools".args=["server.js","--stdio",""]`,
		`mcp_servers."local tools".env={"A"="first","Z"="last"}`,
	}
	if !slices.Equal(got, want) {
		t.Fatalf("Codex MCP overrides = %#v, want %#v", got, want)
	}
}
