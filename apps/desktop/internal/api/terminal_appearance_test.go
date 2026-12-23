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
