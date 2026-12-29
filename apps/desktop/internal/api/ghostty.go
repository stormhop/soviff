package api

import (
	"errors"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type ghosttyAppearance struct {
	Colors map[string]string `json:"colors"`
	Style  map[string]any    `json:"style"`
}

func readGhosttyAppearance(mode string) (ghosttyAppearance, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return ghosttyAppearance{}, err
	}
	xdg := os.Getenv("XDG_CONFIG_HOME")
	if xdg == "" {
		xdg = filepath.Join(home, ".config")
	}
	return ghosttyAppearanceAt(mode, home, xdg, []string{
		"/Applications/Ghostty.app/Contents/Resources/ghostty/themes",
		filepath.Join(home, "Applications", "Ghostty.app", "Contents", "Resources", "ghostty", "themes"),
	})
}

func ghosttyAppearanceAt(mode, home, xdg string, packageThemes []string) (ghosttyAppearance, error) {
	if mode == "" {
		mode = "dark"
	}
	if mode != "light" && mode != "dark" {
		return ghosttyAppearance{}, errors.New("Unknown terminal color mode")
	}
	var config strings.Builder
	var theme string
	for _, dir := range []string{
		filepath.Join(xdg, "ghostty"),
		filepath.Join(home, "Library", "Application Support", "com.mitchellh.ghostty"),
	} {
		data, err := os.ReadFile(filepath.Join(dir, "config.ghostty"))
		if os.IsNotExist(err) {
			data, err = os.ReadFile(filepath.Join(dir, "config"))
		}
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return ghosttyAppearance{}, err
		}
		config.Write(data)
		config.WriteByte('\n')
		for line := range strings.SplitSeq(string(data), "\n") {
			key, value, ok := strings.Cut(line, "=")
			if ok && strings.TrimSpace(key) == "theme" {
				theme = ghosttyThemeForMode(value, mode)
			}
		}
	}
	text := config.String()
	if filepath.IsLocal(theme) && filepath.Base(theme) == theme && theme != "." && !strings.ContainsAny(theme, "/\\") {
		for _, dir := range append([]string{filepath.Join(xdg, "ghostty", "themes")}, packageThemes...) {
			data, err := os.ReadFile(filepath.Join(dir, theme))
			if os.IsNotExist(err) {
				continue
			}
			if err != nil {
				return ghosttyAppearance{}, err
			}
			text = string(data) + "\n" + text
			break
		}
	}
	colors, err := terminalColors("config", text)
	style := ghosttyStyle(text)
	if err != nil && len(style) == 0 {
		return ghosttyAppearance{}, err
	}
	return ghosttyAppearance{Colors: colors, Style: style}, nil
}

func ghosttyStyle(text string) map[string]any {
	style := map[string]any{}
	var fonts []string
	for line := range strings.SplitSeq(text, "\n") {
		key, raw, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		value := strings.Trim(strings.TrimSpace(raw), "\"'")
		switch strings.TrimSpace(key) {
		case "font-family":
			if value == "" {
				fonts = nil
			} else if !strings.ContainsAny(value, "{};\\\"") {
				fonts = append(fonts, value)
			}
		case "font-size":
			if n, err := strconv.ParseFloat(value, 64); err == nil && n >= 6 && n <= 96 {
				style["terminalSize"] = int(math.Round(n))
			}
		case "cursor-style":
			if value == "block" || value == "bar" || value == "underline" {
				style["terminalCursor"] = value
			}
		case "cursor-style-blink":
			if value == "true" || value == "false" {
				style["terminalBlink"] = value == "true"
			}
		case "cursor-opacity":
			if n, err := strconv.ParseFloat(value, 64); err == nil && n >= 0 && n <= 1 {
				style["terminalCursorOpacity"] = n
			}
		}
	}
	if len(fonts) > 0 {
		style["terminalFont"] = strings.Join(append(fonts, "monospace"), ", ")
	}
	return style
}

func ghosttyThemeForMode(value, mode string) string {
	name := strings.Trim(strings.TrimSpace(value), "\"'")
	if !strings.HasPrefix(name, "dark:") && !strings.HasPrefix(name, "light:") {
		return name
	}
	for pair := range strings.SplitSeq(name, ",") {
		if key, theme, ok := strings.Cut(pair, ":"); ok && strings.TrimSpace(key) == mode {
			return strings.Trim(strings.TrimSpace(theme), "\"'")
		}
	}
	return ""
}
