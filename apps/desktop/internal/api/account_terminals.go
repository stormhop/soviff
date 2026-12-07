package api

import (
	"context"
	"log"
	"os"
	"path/filepath"

	"github.com/stormhop/hunklo/apps/desktop/internal/accounts"
	"github.com/stormhop/hunklo/apps/desktop/internal/pty"
)

func (a *API) moveAccountTerminals(ctx context.Context, kind, from, to string) {
	if from == to || (kind != "antigravity" && kind != "claude") || !a.hasTerminals() {
		return
	}
	h := a.Harness
	p, err := h.accountProvider(kind)
	if err != nil {
		return
	}
	binary, err := h.agentExecutable(p)
	if err != nil {
		return
	}
	binary, err = filepath.Abs(binary)
	if err != nil {
		return
	}
	settings := h.appSettingsLocked()
	change := pty.AccountSwitch{Provider: kind, Binary: binary, From: from, To: to, HomeKey: "HOME", SystemHome: os.Getenv("HOME"), Policy: settings.AntigravityAccountSwitchRunningSessions}
	if kind == "claude" {
		change.Policy = settings.ClaudeAccountSwitchRunningSessions
		change.HomeKey = "CLAUDE_CONFIG_DIR"
		change.SystemHome = os.Getenv("CLAUDE_CONFIG_DIR")
		if change.SystemHome == "" {
			change.SystemHome = filepath.Join(os.Getenv("HOME"), ".claude")
		}
		change.NewHome = change.SystemHome
		if to != "" {
			change.NewHome, _, err = accounts.Path(h.store.Dir, kind, to)
			if err != nil {
				return
			}
		}
	}
	if from != "" {
		change.OldHome, _, err = accounts.Path(h.store.Dir, kind, from)
		if err != nil {
			return
		}
	}
	if err := a.terminals.Call(ctx, a.Store.Dir, "switch-agent-account", pty.Request{AccountChange: &change}, nil); err != nil {
		log.Printf("Move %s terminals: %v", kind, err)
	}
}
