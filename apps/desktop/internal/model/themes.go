package model

var LightThemes = map[string]string{
	"light":            "#fdfdfe",
	"github-light":     "#ffffff",
	"catppuccin-latte": "#eff1f5",
	"flexoki-paper":    "#fffcf0",
}

var DarkThemes = map[string]string{
	"dark":             "#1d1c1a",
	"catppuccin-mocha": "#1e1e2e",
	"github-dimmed":    "#22272e",
	"one-dark":         "#282c34",
	"tokyo-night":      "#1a1b26",
	"nord":             "#2e3440",
	"graphite":         "#181a1e",
	"everforest":       "#2d353b",
}

func ThemeBackground(s AppSettings, systemDark bool) string {
	if s.ThemeMode == "dark" || (s.ThemeMode != "light" && systemDark) {
		return DarkThemes[s.DarkTheme]
	}
	return LightThemes[s.LightTheme]
}
