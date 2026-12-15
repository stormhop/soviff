package api

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

func TestUsagePollingWithoutWindow(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture requires POSIX sh")
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "agy")
	data := `#!/bin/sh
echo call >> "$0.calls"
if [ ! -f "$0.ready" ]; then
  touch "$0.ready"
  exit 1
fi
echo '{"groups":[{"name":"Models","buckets":[{"name":"Weekly","remaining_fraction":0.76}]}]}'
`
	if err := os.WriteFile(script, []byte(data), 0o755); err != nil {
		t.Fatal(err)
	}
	synctest.Test(t, func(t *testing.T) {
		h := NewHarness(&Store{Dir: dir})
		defer h.Close()
		if err := h.Configure(AgentRequest{Providers: []Provider{{
			ID: "antigravity", Name: "Antigravity", Kind: "acp", Binary: script,
		}}}); err != nil {
			t.Fatal(err)
		}
		h.WatchUsage()
		a := &API{Harness: h}
		poll := Request{Provider: "antigravity", Action: "poll"}
		if _, err := a.readUsage(t.Context(), poll); err == nil {
			t.Fatal("expected the first poll to fail")
		}
		synctest.Wait()
		time.Sleep(29 * time.Second)
		h.WakeUsage()
		synctest.Wait()
		if len(h.limits.Get("antigravity:")) != 0 {
			t.Fatal("retried before the cooldown elapsed")
		}
		time.Sleep(time.Second)
		synctest.Wait()
		if windows := h.limits.Get("antigravity:"); len(windows) != 1 || windows[0].Used != 24 {
			t.Fatalf("background retry failed: %+v", windows)
		}
		time.Sleep(15 * time.Minute)
		synctest.Wait()
		if _, err := a.readUsage(t.Context(), poll); err != nil {
			t.Fatal(err)
		}
		if err := h.db.SetSetting(appSettingsKey, `{"hiddenStatusSegments":["antigravity"]}`); err != nil {
			t.Fatal(err)
		}
		time.Sleep(15 * time.Minute)
		synctest.Wait()
		if calls, err := os.ReadFile(script + ".calls"); err != nil || string(calls) != "call\ncall\ncall\n" {
			t.Fatalf("unexpected CLI calls %q, err=%v", calls, err)
		}
	})
}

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
