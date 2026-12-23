package api

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

func TestUsagePollingWithoutWindow(t *testing.T) {
	dir := t.TempDir()
	script := providerHelperBinary(t, dir, "agy")
	calls := filepath.Join(dir, "calls")
	ready := filepath.Join(dir, "ready")
	t.Setenv("SOVIFF_PROVIDER_HELPER", "usage")
	t.Setenv("SOVIFF_PROVIDER_CALLS", calls)
	t.Setenv("SOVIFF_PROVIDER_READY", ready)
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
		if calls, err := os.ReadFile(calls); err != nil || string(calls) != "call\ncall\ncall\n" {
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
	script := providerHelperBinary(t, t.TempDir(), "slow-cli")
	t.Setenv("SOVIFF_PROVIDER_HELPER", "wait")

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

func TestAntigravityUsageKeepsAgentError(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "agy")
	refuse := "#!/bin/sh\nprintf '\\033[31mError: Eligibility check failed:\\033[0m not available in your location.\\n' >&2\nexit 1\n"
	if err := os.WriteFile(binary, []byte(refuse), 0o700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: dir})
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "antigravity", Name: "Antigravity", Kind: "acp", Binary: binary}}}); err != nil {
		t.Fatal(err)
	}
	a := &API{Harness: h}
	read := func(action string) (map[string]any, error) {
		value, err := a.readUsage(t.Context(), Request{Provider: "antigravity", Action: action})
		snapshot, _ := value.(map[string]any)
		return snapshot, err
	}
	if _, err := read("refresh"); err == nil || errorCode(err) != "usage_agent_reported" {
		t.Fatalf("refresh error = %v", err)
	}
	want := usage.Failure{Message: "Eligibility check failed: not available in your location.", Code: "usage_agent_reported"}
	for _, action := range []string{"", "poll"} {
		snapshot, err := read(action)
		if err != nil || snapshot["failure"] != want {
			t.Fatalf("%q snapshot = %v, %v", action, snapshot, err)
		}
	}
	ready := "#!/bin/sh\nprintf '%s' '{\"groups\":[{\"name\":\"Gemini\",\"buckets\":[{\"name\":\"Weekly\",\"window\":\"weekly\",\"remaining_fraction\":0.5}]}]}'\n"
	if err := os.WriteFile(binary, []byte(ready), 0o700); err != nil {
		t.Fatal(err)
	}
	snapshot, err := read("refresh")
	if err != nil || snapshot["failure"] != nil || len(snapshot["windows"].([]usage.Window)) != 1 {
		t.Fatalf("recovered snapshot = %v, %v", snapshot, err)
	}
}

func TestPlansWithoutWindowsStillReportBilling(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	h.limits.PutCodex("codex:", []byte(`{"rateLimits":{"planType":"enterprise_cbp_usage_based","credits":{"hasCredits":true,"unlimited":true}}}`), nil)
	snapshot := h.usageSnapshot("codex", accounts.Catalog{Active: map[string]string{}})
	credits, _ := snapshot["credits"].(*usage.Credits)
	if snapshot["plan"] != "enterprise_cbp_usage_based" || credits == nil || !credits.Unlimited || snapshot["updatedAt"].(int64) == 0 {
		t.Fatalf("snapshot = %v", snapshot)
	}
}

func TestAntigravityAccountWithoutQuotaIsNotAnError(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "agy")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\necho 'Error: No quota summary is available for this account' >&2\nexit 1\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: dir})
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "antigravity", Name: "Antigravity", Kind: "acp", Binary: binary}}}); err != nil {
		t.Fatal(err)
	}
	value, err := (&API{Harness: h}).readUsage(t.Context(), Request{Provider: "antigravity", Action: "refresh"})
	snapshot, _ := value.(map[string]any)
	if err != nil || snapshot["failure"] != nil || snapshot["updatedAt"].(int64) == 0 {
		t.Fatalf("%v %v", snapshot, err)
	}
}

func TestUsageWithoutSubscriptionHasItsOwnError(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("PATH", t.TempDir())
	t.Setenv("CLAUDE_CONFIG_DIR", t.TempDir())
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	_, err := (&API{Harness: h}).readUsage(t.Context(), Request{Provider: "claude", Action: "refresh"})
	if errorCode(err) != "usage_no_subscription" {
		t.Fatalf("err = %v, code = %q", err, errorCode(err))
	}
}
