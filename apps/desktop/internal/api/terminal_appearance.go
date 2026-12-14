package api

import (
	"errors"
	"fmt"
	"gopkg.in/yaml.v3"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var ansiNames = []string{"black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"}
var colorHex = regexp.MustCompile("^(?:#|0x)?([a-fA-F0-9]{6})$")

func terminalColors(format, text string) (map[string]string, error) {
	if format == "ghostty" && text == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, err
		}
		var b []byte
		for _, dir := range []string{
			filepath.Join(home, ".config", "ghostty"),
			filepath.Join(home, "Library", "Application Support", "com.mitchellh.ghostty"),
		} {
			b, err = os.ReadFile(filepath.Join(dir, "config.ghostty"))
			if os.IsNotExist(err) {
				b, err = os.ReadFile(filepath.Join(dir, "config"))
			}
			if !os.IsNotExist(err) {
				break
			}
		}
		if err != nil {
			return nil, err
		}
		text = string(b)
	}
	colors := map[string]string{}
	add := func(k, v string) {
		match := colorHex.FindStringSubmatch(strings.TrimSpace(v))
		if match != nil {
			colors[k] = "#" + match[1]
		}
	}
	names := map[string]string{"background": "background", "foreground": "foreground", "cursor": "cursor", "cursor-color": "cursor", "cursor_text_color": "cursorAccent", "selection_background": "selectionBackground", "selection_foreground": "selectionForeground", "selection-background": "selectionBackground", "selection-foreground": "selectionForeground"}
	if format == "warp" || format == "yaml" {
		var data map[string]any
		if err := yaml.Unmarshal([]byte(text), &data); err != nil {
			return nil, err
		}
		if theme, ok := data["colors"].(map[string]any); ok {
			data = theme
		}
		if primary, ok := data["primary"].(map[string]any); ok {
			for _, key := range []string{"background", "foreground"} {
				add(key, fmt.Sprint(primary[key]))
			}
		}
		for key, value := range data {
			if group, ok := value.(map[string]any); ok && (key == "normal" || key == "bright") {
				for n, v := range group {
					for i, name := range ansiNames[:8] {
						if name == n {
							if key == "bright" {
								i += 8
							}
							add(ansiNames[i], fmt.Sprint(v))
						}
					}
				}
				continue
			}
			k := names[key]
			if k == "" {
				k = key
			}
			add(k, fmt.Sprint(value))
		}
	} else {
		for _, line := range strings.Split(text, "\n") {
			fields := strings.Fields(strings.ReplaceAll(line, "=", " "))
			if len(fields) < 2 {
				continue
			}
			k, v := fields[0], fields[1]
			if key := names[k]; key != "" {
				add(key, v)
				continue
			}
			idx := strings.TrimPrefix(k, "color")
			if k == "palette" && len(fields) >= 3 {
				idx = fields[1]
				v = fields[2]
			}
			if n, e := strconv.Atoi(idx); e == nil && n >= 0 && n < len(ansiNames) {
				add(ansiNames[n], v)
			}
		}
	}
	if len(colors) == 0 {
		return nil, errors.New("No terminal colors found")
	}
	return colors, nil
}
func terminalImage(bytes []byte) (string, error) {
	ext := map[string]string{"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp"}[http.DetectContentType(bytes)]
	if ext == "" {
		return "", errors.New("Unsupported clipboard image")
	}
	f, err := os.CreateTemp("", "soviff-clipboard-*"+ext)
	if err != nil {
		return "", err
	}
	if _, err = f.Write(bytes); err != nil {
		f.Close()
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), f.Close()
}
