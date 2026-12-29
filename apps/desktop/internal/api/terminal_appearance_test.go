package api

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestTerminalThemeImports(t *testing.T) {
	colors, err := terminalColors("yaml", "colors:\n  primary:\n    background: '#112233'\n    foreground: '#aabbcc'\n  bright:\n    red: '#ff0011'\n")
	if err != nil || colors["background"] != "#112233" || colors["foreground"] != "#aabbcc" || colors["brightRed"] != "#ff0011" {
		t.Fatalf("YAML palette: %v, %v", colors, err)
	}

	home := t.TempDir()
	testcli.SetHome(t, home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	dir := filepath.Join(home, "Library", "Application Support", "com.mitchellh.ghostty")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "config.ghostty"), []byte("background = 112233\npalette = 1=#cc0000"), 0600); err != nil {
		t.Fatal(err)
	}
	colors, err = terminalColors("ghostty", "")
	if err != nil || colors["background"] != "#112233" || colors["red"] != "#cc0000" {
		t.Fatalf("Ghostty palette: %v, %v", colors, err)
	}
}

func TestGhosttyColorsUsesModeThemeAndExplicitOverrides(t *testing.T) {
	home := t.TempDir()
	xdg := filepath.Join(home, "xdg")
	configDir := filepath.Join(xdg, "ghostty")
	themeDir := filepath.Join(configDir, "themes")
	if err := os.MkdirAll(themeDir, 0700); err != nil {
		t.Fatal(err)
	}
	config := "theme = 'dark:Night Theme,light:Day Theme'\nbackground = #010203\ncursor-text = #eeeeee\npalette = 1=#cc0000\n"
	if err := os.WriteFile(filepath.Join(configDir, "config.ghostty"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(themeDir, "Night Theme"), []byte("background = #111111\nforeground = #aaaaaa\npalette = 1=#111111\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(themeDir, "Day Theme"), []byte("background = #ffffff\nforeground = #222222\n"), 0600); err != nil {
		t.Fatal(err)
	}
	theme, err := ghosttyAppearanceAt("dark", home, xdg, nil)
	if err != nil || theme.Colors["background"] != "#010203" || theme.Colors["foreground"] != "#aaaaaa" || theme.Colors["cursorAccent"] != "#eeeeee" || theme.Colors["red"] != "#cc0000" {
		t.Fatalf("dark Ghostty colors = %v, %v", theme, err)
	}
	theme, err = ghosttyAppearanceAt("light", home, xdg, nil)
	if err != nil || theme.Colors["background"] != "#010203" || theme.Colors["foreground"] != "#222222" {
		t.Fatalf("light Ghostty colors = %v, %v", theme, err)
	}
}

func TestGhosttyStyleOnlyImportsTerminalAppearance(t *testing.T) {
	style := ghosttyStyle("font-family = \"JetBrainsMono Nerd Font\"\nfont-size = 13.5\ncursor-style = bar\ncursor-style-blink = false\ncursor-opacity = 0.6\ncommand = bash\n")
	if len(style) != 5 || style["terminalFont"] != "JetBrainsMono Nerd Font, monospace" || style["terminalSize"] != 14 ||
		style["terminalCursor"] != "bar" || style["terminalBlink"] != false || style["terminalCursorOpacity"] != 0.6 {
		t.Fatal(style)
	}
	if invalid := ghosttyStyle("font-size = 5000\ncursor-style = unknown\ncursor-opacity = -1\nfont-family =\n"); len(invalid) != 0 {
		t.Fatal(invalid)
	}
}

func TestGhosttyColorsUsesConfigFallbackAndPackagedTheme(t *testing.T) {
	home := t.TempDir()
	xdg := filepath.Join(home, "xdg")
	configDir := filepath.Join(xdg, "ghostty")
	packageThemes := filepath.Join(home, "Ghostty.app", "Contents", "Resources", "ghostty", "themes")
	if err := os.MkdirAll(configDir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(packageThemes, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(configDir, "config"), []byte("theme = \"Warm Light\"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(packageThemes, "Warm Light"), []byte("background = 112233\nforeground = 445566\n"), 0600); err != nil {
		t.Fatal(err)
	}
	theme, err := ghosttyAppearanceAt("light", home, xdg, []string{packageThemes})
	if err != nil || theme.Colors["background"] != "#112233" || theme.Colors["foreground"] != "#445566" {
		t.Fatalf("packaged Ghostty theme = %v, %v", theme, err)
	}
}

func TestGhosttyColorsAppliesLaterConfigAndThemeFiles(t *testing.T) {
	home := t.TempDir()
	xdg := filepath.Join(home, "xdg")
	xdgGhostty := filepath.Join(xdg, "ghostty")
	appGhostty := filepath.Join(home, "Library", "Application Support", "com.mitchellh.ghostty")
	for _, dir := range []string{xdgGhostty, appGhostty} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.MkdirAll(filepath.Join(xdgGhostty, "themes"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(xdgGhostty, "config.ghostty"), []byte("theme = First\nbackground = #111111\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(xdgGhostty, "themes", "First"), []byte("background = #222222\nforeground = #333333\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(appGhostty, "config.ghostty"), []byte("theme = Second\nbackground = #444444\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(xdgGhostty, "themes", "Second"), []byte("background = #555555\nforeground = #666666\n"), 0600); err != nil {
		t.Fatal(err)
	}
	theme, err := ghosttyAppearanceAt("dark", home, xdg, nil)
	if err != nil || theme.Colors["background"] != "#444444" || theme.Colors["foreground"] != "#666666" {
		t.Fatalf("merged Ghostty colors = %v, %v", theme, err)
	}
}

func TestGhosttyColorsRejectsInvalidModeAndThemePath(t *testing.T) {
	home := t.TempDir()
	xdg := filepath.Join(home, "xdg")
	configDir := filepath.Join(xdg, "ghostty")
	if err := os.MkdirAll(configDir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(configDir, "outside"), []byte("foreground = #112233\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(configDir, "config.ghostty"), []byte("theme = ../outside\nbackground = #abcdef\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := ghosttyAppearanceAt("auto", home, xdg, nil); err == nil {
		t.Fatal("expected invalid mode to fail")
	}
	theme, err := ghosttyAppearanceAt("dark", home, xdg, []string{home})
	if err != nil || theme.Colors["background"] != "#abcdef" || len(theme.Colors) != 1 {
		t.Fatalf("Ghostty colors = %v, %v", theme, err)
	}
}
