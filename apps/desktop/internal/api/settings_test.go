package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestSettingsGetSetAndMenuSync(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()

	var synced []MenuCommand
	srv := &API{
		Store:   st,
		Harness: h,
		SyncMenu: func(cmds []MenuCommand, _ string) {
			synced = append([]MenuCommand(nil), cmds...)
		},
	}

	post := func(route string, body any) *httptest.ResponseRecorder {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/api/"+route, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	res := post("settings/get", map[string]any{})
	if res.Code != http.StatusOK {
		t.Fatalf("settings/get status = %d %s", res.Code, res.Body.String())
	}
	var initial AppSettings
	if err := json.Unmarshal(res.Body.Bytes(), &initial); err != nil {
		t.Fatal(err)
	}
	if initial.UILanguage != "system" || initial.Mode != "auto" || initial.ThemeMode != "system" || initial.DefaultEditor != "goland" {
		t.Fatalf("unexpected defaults: %+v", initial)
	}

	res = post("settings/set", map[string]any{
		"patch": map[string]any{
			"provider":      "codex",
			"effort":        "ultra",
			"mode":          "plan",
			"themeMode":     "light",
			"uiLanguage":    "ru",
			"defaultEditor": "zed",
		},
	})
	if res.Code != http.StatusOK {
		t.Fatalf("settings/set status = %d %s", res.Code, res.Body.String())
	}
	var updated AppSettings
	if err := json.Unmarshal(res.Body.Bytes(), &updated); err != nil {
		t.Fatal(err)
	}
	if updated.UILanguage != "ru" || updated.Provider != "codex" || updated.Effort != "ultra" || updated.Mode != "plan" || updated.ThemeMode != "light" || updated.DefaultEditor != "zed" {
		t.Fatalf("unexpected updated settings: %+v", updated)
	}
	if !updated.CollapseViewed {
		t.Fatalf("unspecified settings were not preserved: %+v", updated)
	}

	res = post("settings/get", map[string]any{})
	var reloaded AppSettings
	if err := json.Unmarshal(res.Body.Bytes(), &reloaded); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(reloaded, updated) {
		t.Fatalf("reloaded %+v != updated %+v", reloaded, updated)
	}

	menuReq := []MenuCommand{
		{ID: "new-thread", Title: "New thread", Menu: "File", Accelerator: "CmdOrCtrl+N", Enabled: true},
	}
	res = post("menu/sync", map[string]any{"menu": menuReq})
	if res.Code != http.StatusOK {
		t.Fatalf("menu/sync status = %d %s", res.Code, res.Body.String())
	}
	if len(synced) != 1 || synced[0].ID != "new-thread" {
		t.Fatalf("synced menu = %+v", synced)
	}
}

func TestGlobalSettingsStoredBeforeSettingsScreen(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()
	a := &API{Store: st, Harness: h}
	if err := h.DB().SetSetting(appSettingsKey, `{"themeMode":"light","worktree":true}`); err != nil {
		t.Fatal(err)
	}
	s, err := a.GetSettings()
	if err != nil || s.UILanguage != "system" || s.ThemeMode != "light" || !s.Worktree || s.AgentPermissionDefault != "full-access" || !s.AgentWorkspaceTrustEnabled || !s.GeneratedChatTitles || s.CleanupInactiveDays != 30 || s.TerminalShortcutPolicy != "soviff-first" {
		t.Fatalf("Read settings: %+v %v", s, err)
	}
	if !s.EditorPreviewTabsEnabled || !s.ConfirmClosePinnedTab || s.CtrlTabOrderMode != "mru" ||
		s.DiffShowWhitespace || !s.TerminalBoldBright || !s.TerminalInlineImages || s.TerminalMinimumContrast != 0 {
		t.Fatalf("Unexpected defaults for settings added after profile creation: %+v", s)
	}
	s, err = a.SetSettings(json.RawMessage(`{"agentDefaultArgs":{"codex":"--sandbox danger-full-access --model 'one two' -c approval_policy=never --full-auto -sread-only -capprovals_reviewer=user"},"shortcutOverrides":{"test":[["mod","r"]]}}`))
	if err != nil {
		t.Fatal(err)
	}
	words, err := cleanAgentArguments("codex", s.AgentDefaultArgs["codex"])
	if err != nil || !reflect.DeepEqual(words, []string{"--model", "one two"}) {
		t.Fatalf("Arguments: %v %v", words, err)
	}
	s, err = a.SetSettings(json.RawMessage(`{"shortcutOverrides":{}}`))
	if err != nil || len(s.ShortcutOverrides) != 0 || !s.Worktree {
		t.Fatalf("Reset: %+v %v", s, err)
	}
	if _, err = a.SetSettings(json.RawMessage(`{"cleanupInactiveDays":0}`)); err == nil {
		t.Fatal("Accepted invalid interval")
	}
}

func TestSettingsCLILinkOwnership(t *testing.T) {
	home := t.TempDir()
	bin := filepath.Join(home, ".local", "bin")
	exe := filepath.Join(home, "Soviff")
	call := func(route string) (map[string]any, error) {
		return settingsCLILink("settings/cli/"+route, exe, home, []string{bin})
	}
	for range 2 {
		state, err := call("register")
		if err != nil || state["installed"] != true || state["inPath"] != true {
			t.Fatalf("register: %v %v", state, err)
		}
	}
	if _, err := call("remove"); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(bin, "soviff")
	if err := os.WriteFile(path, []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := call("register"); err == nil {
		t.Fatal("Replaced existing command")
	}
	if _, err := call("remove"); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "existing" {
		t.Fatal("Foreign command changed")
	}
}

func TestHeaderProviders(t *testing.T) {
	settings := AppSettings{
		HeaderProviders:      []string{"", "claude", "antigravity", "antigravity", "codex", "other"},
		HiddenStatusSegments: []string{"claude"},
	}
	got := sanitizeAppSettings(settings).HeaderProviders
	if !reflect.DeepEqual(got, []string{"antigravity", "codex", "other"}) {
		t.Fatalf("unexpected header providers %v", got)
	}
}
