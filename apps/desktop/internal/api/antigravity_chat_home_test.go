package api

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestAntigravityMethodEnvironment(t *testing.T) {
	base := []string{"PATH=/usr/bin", "GEMINI_API_KEY=key", "GOOGLE_GEMINI_BASE_URL=https://example.test", "GOOGLE_CLOUD_PROJECT=project", "GOOGLE_APPLICATION_CREDENTIALS=/adc", "AGY_ACCOUNT=other", "AGY_LLM_GATEWAY_ENDPOINT=other", "AGY_ADC_AUTH=1"}
	for method, want := range map[string][]string{
		"oauth-personal": base,
		"gemini-api-key": base[0:3],
		"agent-platform": {base[0], base[3], base[4]},
	} {
		if got := antigravityMethodEnvironment(base, method); !slices.Equal(got, want) {
			t.Errorf("%s environment = %v, want %v", method, got, want)
		}
	}
}

func TestAntigravityChatHomeAndAccountAfterSelectionChanges(t *testing.T) {
	root := t.TempDir()
	userHome := t.TempDir()
	testcli.SetHome(t, userHome)
	t.Setenv("GEMINI_HOME", filepath.Join(userHome, ".gemini"))
	t.Setenv("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "true")
	h := NewHarness(&Store{Dir: root})
	t.Cleanup(h.Close)
	trust, err := agentFolderTrustKey(root)
	if err != nil {
		t.Fatal(err)
	}
	if err := h.db.SetSetting(trust, "trusted"); err != nil {
		t.Fatal(err)
	}
	c := accounts.Catalog{Active: map[string]string{}}
	profile, err := c.Add(root, "antigravity", "Legacy", false)
	if err != nil {
		t.Fatal(err)
	}
	p := Provider{ID: "custom-agy", Name: "Antigravity", Kind: "acp", Binary: testcli.Placeholder(), Args: []string{"acp"}}
	thread, _, err := h.db.CreateThread(model.Thread{ID: "google-chat", Repo: root, WorkspacePath: root, Provider: p.ID})
	if err != nil {
		t.Fatal(err)
	}
	read := func(thread model.Thread, expectedAccount, expectedHome string) {
		t.Helper()
		cfg, err := h.sessionConfigFor(thread, p)
		if err != nil {
			t.Fatal(err)
		}
		gemini, _ := envValue(cfg.Env, "GEMINI_HOME")
		if cfg.Account != expectedAccount || gemini != expectedHome {
			t.Fatalf("chat %s account/home = %q, %q, want %q, %q", thread.ID, cfg.Account, gemini, expectedAccount, expectedHome)
		}
	}
	read(thread, "", filepath.Join(userHome, ".gemini"))
	c.Active["antigravity"] = profile.ID
	if err := h.saveAccountCatalog(c); err != nil {
		t.Fatal(err)
	}
	read(thread, profile.ID, filepath.Join(userHome, ".gemini"))
	legacy, _, err := h.db.CreateThread(model.Thread{ID: "legacy", Repo: root, WorkspacePath: root, Provider: p.ID})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.db.ChatAccount(legacy.ID, "antigravity", profile.ID); err != nil {
		t.Fatal(err)
	}
	c.Active["antigravity"] = ""
	if err := h.saveAccountCatalog(c); err != nil {
		t.Fatal(err)
	}
	read(legacy, profile.ID, filepath.Join(root, "antigravity-homes", profile.ID, ".gemini"))
	if err := h.saveAntigravityChatAuth(AntigravityChatAuthConfig{Method: "agent-platform", GCPProject: "fixture-project"}); err != nil {
		t.Fatal(err)
	}
	adc := filepath.Join(userHome, "adc.json")
	if err := os.WriteFile(adc, []byte(`{"type":"authorized_user"}`), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GOOGLE_APPLICATION_CREDENTIALS", adc)
	keyless, _, err := h.db.CreateThread(model.Thread{ID: "adc-chat", Repo: root, WorkspacePath: root, Provider: p.ID})
	if err != nil {
		t.Fatal(err)
	}
	owned := filepath.Join(root, "antigravity-agy-chat")
	read(keyless, "", owned)
	if err := h.saveAntigravityChatAuth(AntigravityChatAuthConfig{Method: "oauth-business", GCPProject: "fixture-project", GCPLocation: "global"}); err != nil {
		t.Fatal(err)
	}
	enterprise, _, err := h.db.CreateThread(model.Thread{ID: "enterprise-chat", Repo: root, WorkspacePath: root, Provider: p.ID})
	if err != nil {
		t.Fatal(err)
	}
	read(enterprise, "", owned)
	read(thread, "", filepath.Join(userHome, ".gemini"))
	origin, err := h.db.CurrentChatAccount(keyless.ID, p.ID, "antigravity", "")
	if err != nil || origin != antigravityChatHome {
		t.Fatalf("saved chat home = %q, err = %v", origin, err)
	}
	if err := h.saveAntigravityChatAuth(AntigravityChatAuthConfig{Method: "oauth-personal"}); err != nil {
		t.Fatal(err)
	}
	probe, err := h.profileEnvironment(p, keyless.ID)
	if err != nil || len(probe) != 0 {
		t.Fatalf("Google model discovery env = %v, err = %v", probe, err)
	}
	read(keyless, "", owned)
}
