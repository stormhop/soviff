package api

import (
	"errors"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
)

var fileLineSuffix = regexp.MustCompile(`(?::(\d+)(?::\d+)?|#L(\d+)(?:-L?\d+)?)$`)

func parseLocalFilePath(repo, rawPath string) (string, string, error) {
	cleaned := strings.TrimSpace(rawPath)
	if cleaned == "" {
		return "", "", errors.New("File path is required")
	}
	if strings.HasPrefix(strings.ToLower(cleaned), "file://") {
		if parsed, err := url.Parse(cleaned); err == nil && parsed.Path != "" {
			cleaned = parsed.Path
		}
	}
	if unescaped, err := url.PathUnescape(cleaned); err == nil {
		cleaned = unescaped
	}
	line := ""
	if _, err := os.Stat(cleaned); err != nil {
		if m := fileLineSuffix.FindStringSubmatch(cleaned); m != nil {
			if m[1] != "" {
				line = m[1]
			} else {
				line = m[2]
			}
			cleaned = cleaned[:len(cleaned)-len(m[0])]
		}
	}
	if !filepath.IsAbs(cleaned) {
		if repo == "" {
			return "", "", errors.New("File not found")
		}
		cleaned = filepath.Join(repo, cleaned)
	}
	cleaned = filepath.Clean(cleaned)
	if _, err := os.Stat(cleaned); err != nil {
		return "", "", errors.New("File not found")
	}
	return cleaned, line, nil
}

func openLocalFile(repo, rawPath, target string) error {
	filePath, line, err := parseLocalFilePath(repo, rawPath)
	if err != nil {
		return err
	}
	t := strings.ToLower(strings.TrimSpace(target))
	if runtime.GOOS == "darwin" {
		switch t {
		case "finder":
			return exec.Command("open", "-R", filePath).Start()
		case "goland":
			if line != "" {
				return exec.Command("open", "-a", "GoLand", "--args", "--line", line, filePath).Start()
			}
			return exec.Command("open", "-a", "GoLand", filePath).Start()
		case "vscode":
			return exec.Command("open", "-a", "Visual Studio Code", filePath).Start()
		case "zed":
			return exec.Command("open", "-a", "Zed", filePath).Start()
		case "cursor":
			return exec.Command("open", "-a", "Cursor", filePath).Start()
		default:
			return exec.Command("open", filePath).Start()
		}
	}
	if runtime.GOOS == "linux" {
		switch t {
		case "finder":
			return exec.Command("xdg-open", filepath.Dir(filePath)).Start()
		case "vscode":
			if line != "" {
				return exec.Command("code", "-g", filePath+":"+line).Start()
			}
			return exec.Command("code", filePath).Start()
		case "cursor":
			if line != "" {
				return exec.Command("cursor", "-g", filePath+":"+line).Start()
			}
			return exec.Command("cursor", filePath).Start()
		case "zed":
			if line != "" {
				return exec.Command("zed", filePath+":"+line).Start()
			}
			return exec.Command("zed", filePath).Start()
		case "goland":
			if line != "" {
				return exec.Command("goland", "--line", line, filePath).Start()
			}
			return exec.Command("goland", filePath).Start()
		default:
			return exec.Command("xdg-open", filePath).Start()
		}
	}
	return errors.New("Open in external app is not supported on this OS")
}

func openInTarget(repo, target string) error {
	root, err := Root(repo)
	if err != nil {
		return err
	}
	t := strings.ToLower(strings.TrimSpace(target))
	if runtime.GOOS == "darwin" {
		switch t {
		case "finder":
			return exec.Command("open", root).Start()
		case "terminal":
			return exec.Command("open", "-a", "Terminal", root).Start()
		case "goland":
			return exec.Command("open", "-a", "GoLand", root).Start()
		case "vscode":
			return exec.Command("open", "-a", "Visual Studio Code", root).Start()
		case "zed":
			return exec.Command("open", "-a", "Zed", root).Start()
		case "cursor":
			return exec.Command("open", "-a", "Cursor", root).Start()
		default:
			return errors.New("Unsupported open target")
		}
	}
	if runtime.GOOS == "linux" {
		switch t {
		case "finder":
			return exec.Command("xdg-open", root).Start()
		case "vscode":
			return exec.Command("code", root).Start()
		case "zed":
			return exec.Command("zed", root).Start()
		case "cursor":
			return exec.Command("cursor", root).Start()
		case "goland":
			return exec.Command("goland", root).Start()
		case "terminal":
			return exec.Command("x-terminal-emulator", "--working-directory="+root).Start()
		default:
			return errors.New("Unsupported open target")
		}
	}
	return errors.New("Open in external app is not supported on this OS")
}
