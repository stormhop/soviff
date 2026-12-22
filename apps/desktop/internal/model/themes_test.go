package model

import (
	"os"
	"strings"
	"testing"
)

func TestThemeBackgroundsMatchTokens(t *testing.T) {
	raw, err := os.ReadFile("../../frontend/src/app/styles/tokens.css")
	if err != nil {
		t.Fatal(err)
	}
	css := string(raw)
	for _, themes := range []map[string]string{LightThemes, DarkThemes} {
		for id, background := range themes {
			_, block, found := strings.Cut(css, `[data-scheme="`+id+`"] {`)
			block, _, _ = strings.Cut(block, "}")
			if !found || !strings.Contains(block, "--workspace-body: "+background+";") {
				t.Errorf("%s background differs from tokens.css", id)
			}
		}
	}
}

func TestThemeBackgroundFollowsMode(t *testing.T) {
	for _, tt := range []struct {
		mode string
		dark bool
		want string
	}{
		{"system", true, "#2e3440"}, {"system", false, "#fffcf0"},
		{"light", true, "#fffcf0"}, {"dark", false, "#2e3440"},
	} {
		s := AppSettings{ThemeMode: tt.mode, LightTheme: "flexoki-paper", DarkTheme: "nord"}
		if got := ThemeBackground(s, tt.dark); got != tt.want {
			t.Errorf("%s dark=%v: %s", tt.mode, tt.dark, got)
		}
	}
}
