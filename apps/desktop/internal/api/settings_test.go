package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
	if initial.UILanguage != "system" || initial.ThemeMode != "system" || initial.DefaultEditor != "goland" {
		t.Fatalf("unexpected defaults: %+v", initial)
	}

	res = post("settings/set", map[string]any{
		"patch": map[string]any{
			"provider":      "codex",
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
	if updated.UILanguage != "ru" || updated.Provider != "codex" || updated.ThemeMode != "light" || updated.DefaultEditor != "zed" {
		t.Fatalf("unexpected updated settings: %+v", updated)
	}
	if !updated.NotifyDone || updated.SourceControlGroupOrder != "changes-first" {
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

func TestEditorAppearanceDefaultsAndOverrides(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()
	a := &API{Store: st, Harness: h}
	for _, tt := range []struct {
		raw  string
		size int
		font string
	}{
		{`{}`, 14, "Menlo"},
		{`{"darkTheme":"dark","editorDarkTheme":"catppuccin-mocha"}`, 14, "Menlo"},
		{`{"codeFontSize":15,"editorFont":""}`, 15, ""},
		{`{"codeFontSize":12,"editorFont":"Fira Code"}`, 12, "Fira Code"},
		{`{"codeFontSize":12,"editorFont":"","terminalFont":"Monaco"}`, 12, ""},
	} {
		if err := h.DB().SetSetting(appSettingsKey, tt.raw); err != nil {
			t.Fatal(err)
		}
		s, err := a.GetSettings()
		if err != nil || s.CodeFontSize != tt.size || s.EditorFont != tt.font || s.DarkTheme != "dark" {
			t.Fatalf("read %s: %v %d %q %q", tt.raw, err, s.CodeFontSize, s.EditorFont, s.DarkTheme)
		}
	}
	if _, err := a.SetSettings(json.RawMessage(`{"editorFont":"","codeFontSize":12,"terminalFont":"IBM Plex Mono, SF Mono, Menlo, Monaco, monospace","darkTheme":"catppuccin-mocha"}`)); err != nil {
		t.Fatal(err)
	}
	s, err := a.GetSettings()
	if err != nil || s.DarkTheme != "catppuccin-mocha" || s.CodeFontSize != 12 || s.EditorFont != "" {
		t.Fatalf("editor settings after reload: %v %q %d %q", err, s.DarkTheme, s.CodeFontSize, s.EditorFont)
	}
}

func TestInterfaceAndChatFontSizesDefaultsBoundsAndPersistence(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()
	a := &API{Store: st, Harness: h}
	for _, tt := range []struct {
		raw  string
		ui   int
		chat int
	}{
		{`{}`, 11, 12},
		{`{"uiFontSize":10,"chatFontSize":10}`, 10, 10},
		{`{"uiFontSize":14,"chatFontSize":18}`, 14, 18},
		{`{"uiFontSize":9,"chatFontSize":19}`, 11, 12},
		{`{"uiFontSize":15,"chatFontSize":9}`, 11, 12},
	} {
		if err := h.DB().SetSetting(appSettingsKey, tt.raw); err != nil {
			t.Fatal(err)
		}
		s, err := a.GetSettings()
		if err != nil || s.UIFontSize != tt.ui || s.ChatFontSize != tt.chat {
			t.Fatalf("read %s: %v ui=%d chat=%d", tt.raw, err, s.UIFontSize, s.ChatFontSize)
		}
	}
	if _, err := a.SetSettings(json.RawMessage(`{"uiFontSize":10,"chatFontSize":18}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := a.SetSettings(json.RawMessage(`{"chatFontSize":14}`)); err != nil {
		t.Fatal(err)
	}
	s, err := a.GetSettings()
	if err != nil || s.UIFontSize != 10 || s.ChatFontSize != 14 {
		t.Fatalf("saved independent sizes: %v ui=%d chat=%d", err, s.UIFontSize, s.ChatFontSize)
	}
}

func TestGlobalSettingsStoredBeforeSettingsScreen(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()
	a := &API{Store: st, Harness: h}
	if err := h.DB().SetSetting(appSettingsKey, `{"themeMode":"light","sourceControlGroupOrder":""}`); err != nil {
		t.Fatal(err)
	}
	s, err := a.GetSettings()
	if err != nil || s.UILanguage != "system" || s.ThemeMode != "light" || s.SourceControlGroupOrder != "changes-first" || s.AgentPermissionDefault != "full-access" || !s.AgentWorkspaceTrustEnabled || !s.GeneratedChatTitles || s.CleanupInactiveDays != 30 || s.TerminalShortcutPolicy != "soviff-first" {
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
	if err != nil || len(s.ShortcutOverrides) != 0 || s.ThemeMode != "light" {
		t.Fatalf("Reset: %+v %v", s, err)
	}
	if _, err = a.SetSettings(json.RawMessage(`{"cleanupInactiveDays":0}`)); err == nil {
		t.Fatal("Accepted invalid interval")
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

func TestAppThemesSurviveReloadAndRejectUnknownIDs(t *testing.T) {
	a := &API{Store: &Store{Dir: t.TempDir()}}
	if _, err := a.SetSettings(json.RawMessage(`{"lightTheme":"github-light","darkTheme":"tokyo-night"}`)); err != nil {
		t.Fatal(err)
	}
	s, err := a.GetSettings()
	if err != nil || s.LightTheme != "github-light" || s.DarkTheme != "tokyo-night" {
		t.Fatalf("saved themes: %v %q %q", err, s.LightTheme, s.DarkTheme)
	}
	s, err = a.SetSettings(json.RawMessage(`{"lightTheme":"nord","darkTheme":"missing"}`))
	if err != nil || s.LightTheme != "light" || s.DarkTheme != "dark" {
		t.Fatalf("unknown themes: %v %q %q", err, s.LightTheme, s.DarkTheme)
	}
}

func TestTurningOffPromptSuggestionsClearsAndBlocksThem(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()
	a := &API{Store: st, Harness: h}
	sink := &threadSink{h: h, threadID: "chat"}
	sink.PromptSuggestion("Run the tests")
	if got := h.promptSuggestion("chat"); got != "Run the tests" {
		t.Fatalf("enabled by default: %q", got)
	}
	if _, err := a.SetSettings(json.RawMessage(`{"promptSuggestions":false}`)); err != nil {
		t.Fatal(err)
	}
	if got := h.promptSuggestion("chat"); got != "" {
		t.Fatalf("kept %q after turning off", got)
	}
	sink.PromptSuggestion("Open a pull request")
	if got := h.promptSuggestion("chat"); got != "" {
		t.Fatalf("accepted %q while off", got)
	}
}
