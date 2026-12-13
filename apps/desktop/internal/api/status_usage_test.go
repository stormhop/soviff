package api

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

func TestUsageRefreshError(t *testing.T) {
	err := usageRefreshError("codex", context.Background(), context.DeadlineExceeded)
	if errorCode(err) != "usage_timeout" {
		t.Fatalf("errorCode = %q, want usage_timeout", errorCode(err))
	}
	if err.Error() != "Codex usage refresh timed out" {
		t.Fatalf("err = %q, want %q", err.Error(), "Codex usage refresh timed out")
	}

	parentCtx, cancel := context.WithCancel(context.Background())
	cancel()
	cancelled := usageRefreshError("codex", parentCtx, context.DeadlineExceeded)
	if !errors.Is(cancelled, context.Canceled) {
		t.Fatalf("cancelled = %v, want context.Canceled", cancelled)
	}
	if errorCode(cancelled) != "" {
		t.Fatalf("cancelled errorCode = %q, want empty", errorCode(cancelled))
	}
}

func TestReadUsageTimeoutReturnsFriendlyError(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture requires POSIX sh")
	}

	script := filepath.Join(t.TempDir(), "slow-cli.sh")
	if err := os.WriteFile(script, []byte("#!/bin/sh\nsleep 5\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	t.Run("antigravity", func(t *testing.T) {
		prev := antigravityUsageTimeout
		antigravityUsageTimeout = 100 * time.Millisecond
		defer func() { antigravityUsageTimeout = prev }()

		store := &Store{Dir: t.TempDir()}
		h := NewHarness(store)
		defer h.Close()
		if err := h.Configure(AgentRequest{Providers: []Provider{{
			ID:     "antigravity",
			Name:   "Antigravity",
			Kind:   "acp",
			Binary: script,
			Args:   []string{"acp"},
		}}}); err != nil {
			t.Fatal(err)
		}

		a := &API{Store: store, Harness: h}
		_, err := a.readUsage(context.Background(), Request{Provider: "antigravity", Action: "refresh"})
		if err == nil {
			t.Fatal("expected timeout error")
		}
		if errorCode(err) != "usage_timeout" {
			t.Fatalf("errorCode = %q, want usage_timeout (err=%v)", errorCode(err), err)
		}
		if err.Error() != "Antigravity usage refresh timed out" {
			t.Fatalf("err = %q, want %q", err.Error(), "Antigravity usage refresh timed out")
		}
	})

	t.Run("codex", func(t *testing.T) {
		prev := codexProbeUsageTimeout
		codexProbeUsageTimeout = 100 * time.Millisecond
		defer func() { codexProbeUsageTimeout = prev }()

		store := &Store{Dir: t.TempDir()}
		h := NewHarness(store)
		defer h.Close()
		if err := h.Configure(AgentRequest{Providers: []Provider{{
			ID:     "codex",
			Name:   "Codex",
			Kind:   "codex",
			Binary: script,
		}}}); err != nil {
			t.Fatal(err)
		}

		a := &API{Store: store, Harness: h}
		_, err := a.readUsage(context.Background(), Request{Provider: "codex", Action: "refresh"})
		if err == nil {
			t.Fatal("expected timeout error")
		}
		if errorCode(err) != "usage_timeout" {
			t.Fatalf("errorCode = %q, want usage_timeout (err=%v)", errorCode(err), err)
		}
		if err.Error() != "Codex usage refresh timed out" {
			t.Fatalf("err = %q, want %q", err.Error(), "Codex usage refresh timed out")
		}
	})
}

func TestAccountWindowsUseTheirOwnProviderSnapshot(t *testing.T) {
	h := &Harness{}
	catalog := accounts.Catalog{
		Active: map[string]string{"claude": "work"},
		Accounts: []accounts.Account{
			{Provider: "claude", ID: "work"},
			{Provider: "claude", ID: "empty"},
			{Provider: "codex", ID: "personal"},
		},
	}
	h.limits.Put("claude:", []usage.Window{{Used: 12}})
	h.limits.Put("claude:work", []usage.Window{{Used: 75}})
	h.limits.Put("codex:personal", []usage.Window{{Used: 88}})
	windows := h.usageSnapshot("claude", catalog)["accountWindows"].(map[string][]usage.Window)
	if len(windows) != 3 || len(windows[""]) != 1 || windows[""][0].Used != 12 ||
		len(windows["work"]) != 1 || windows["work"][0].Used != 75 || len(windows["empty"]) != 0 {
		t.Fatalf("unexpected account windows: %v", windows)
	}
	if _, found := windows["personal"]; found {
		t.Fatal("account windows include another provider")
	}
}
