package api

import (
	"os"
	"slices"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
)

func TestForkChatIntoTerminal(t *testing.T) {
	h, project := stageFourFixture(t)
	if _, err := h.db.UpdateProject(project.ID, func(p *model.Project) error { p.AgentTrust = "trusted"; return nil }); err != nil {
		t.Fatal(err)
	}
	workspaces, err := h.workspaceList(project.ID)
	if err != nil || len(workspaces) != 1 {
		t.Fatal(workspaces, err)
	}
	ws := workspaces[0].ID
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if err := h.Configure(AgentRequest{Providers: []Provider{
		{ID: "codex", Name: "Codex", Kind: "codex", Binary: binary},
		{ID: "claude", Name: "Claude", Kind: "claude", Binary: binary},
	}}); err != nil {
		t.Fatal(err)
	}
	for kind, want := range map[string][]string{
		"codex":  {"-c", provider.CodexFolderTrustOverride(workspaces[0].Path), "fork", "provider-session"},
		"claude": {"--resume", "provider-session", "--fork-session"},
	} {
		chat, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: ws, Provider: kind})
		if err != nil {
			t.Fatal(err)
		}
		req := pty.Request{ForkChatID: chat.ID, Spec: pty.Spec{WorkspaceID: ws, Command: "initial command"}}
		if err = h.prepareChatTerminal(&req); err == nil {
			t.Fatal("expected unavailable conversation")
		}
		if err = h.db.UpdateThreadRemoteID(chat.ID, "provider-session"); err != nil {
			t.Fatal(err)
		}
		if err = h.prepareChatTerminal(&req); err != nil || req.Shell != binary || !slices.Equal(req.Args, want) || req.Command != "" {
			t.Fatal(req.Shell, req.Args, err)
		}
		req.WorkspaceID = "elsewhere"
		if err = h.prepareChatTerminal(&req); err == nil {
			t.Fatal("expected a workspace mismatch")
		}
	}
}
