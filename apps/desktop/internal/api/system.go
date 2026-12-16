package api

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

var fileLineSuffix = regexp.MustCompile(`(?::(\d+)(?::\d+)?|#L(\d+)(?:-L?\d+)?)$`)

func isHTMLFile(path string) bool {
	ext := strings.ToLower(filepath.Ext(path))
	return ext == ".html" || ext == ".htm"
}

func parseLocalFilePath(repo, rawPath string) (string, string, error) {
	cleaned := strings.TrimSpace(rawPath)
	if cleaned == "" {
		return "", "", errors.New("File path is required")
	}
	if runtime.GOOS == "windows" && strings.HasPrefix(strings.ToLower(cleaned), "file://") {
		cleaned = strings.ReplaceAll(cleaned, `\`, "/")
	}
	suffix := strings.IndexAny(cleaned, "?#")
	if runtime.GOOS == "windows" && filepath.IsAbs(cleaned) && suffix >= 0 && isHTMLFile(cleaned[:suffix]) && !strings.HasPrefix(cleaned[suffix:], "#L") {
		cleaned = cleaned[:suffix]
		suffix = -1
	}
	if strings.HasPrefix(strings.ToLower(cleaned), "file://") || (suffix >= 0 && isHTMLFile(cleaned[:suffix])) {
		if parsed, err := url.Parse(cleaned); err == nil && parsed.Path != "" && (parsed.Scheme == "" || parsed.Scheme == "file") {
			cleaned = fileURLPath(parsed.Host, parsed.EscapedPath(), runtime.GOOS == "windows")
			fragment := "#" + parsed.Fragment
			if fileLineSuffix.FindString(fragment) == fragment {
				cleaned += fragment
			}
		}
	}
	if unescaped, err := url.PathUnescape(cleaned); err == nil {
		cleaned = unescaped
	}
	if runtime.GOOS == "windows" {
		cleaned = filepath.FromSlash(fileURLPath("", cleaned, true))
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
	if t == "browser" {
		info, err := os.Stat(filePath)
		if err != nil {
			return err
		}
		if info.IsDir() {
			t = "finder"
		} else if !info.Mode().IsRegular() || !isHTMLFile(filePath) {
			return errors.New("Expected a local HTML file")
		}
	}
	if runtime.GOOS == "windows" {
		return windowsOpen(t, filePath, line, false)
	}
	if runtime.GOOS == "darwin" {
		var args []string
		switch t {
		case "browser":
			const script = `ObjC.import('AppKit')
$.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString('https://example.com')).path.js`
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			output, err := exec.CommandContext(ctx, "/usr/bin/osascript", "-l", "JavaScript", "-e", script).Output()
			browser := strings.TrimSpace(string(output))
			if err != nil || browser == "" {
				return errors.New("System browser unavailable")
			}
			return exec.Command("open", "-a", browser, filePath).Run()
		case "finder":
			args = []string{"-R", filePath}
		case "goland":
			args = []string{"-a", "GoLand", filePath}
			if line != "" {
				args = []string{"-a", "GoLand", "--args", "--line", line, filePath}
			}
		case "vscode", "zed", "cursor":
			app := map[string]string{"vscode": "Visual Studio Code", "zed": "Zed", "cursor": "Cursor"}[t]
			args = []string{"-a", app, filePath}
		default:
			args = []string{filePath}
		}
		if err := exec.Command("open", args...).Run(); err == nil {
			return nil
		} else if args[0] != "-a" {
			return err
		}
		if output, err := exec.Command("open", "-t", filePath).CombinedOutput(); err != nil {
			return fmt.Errorf("Could not open %s: %w %s", filepath.Base(filePath), err, strings.TrimSpace(string(output)))
		}
		return nil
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
	return openInDirectory(root, target)
}

func openInDirectory(root, target string) error {
	if info, err := os.Stat(root); err != nil || !info.IsDir() {
		return errors.New("Workspace directory is unavailable")
	}
	t := strings.ToLower(strings.TrimSpace(target))
	var bundleID, command string
	for _, app := range openInApps {
		if app.id == t {
			bundleID, command = app.bundleID, app.command
			break
		}
	}
	if command == "" {
		return errors.New("Unsupported open target")
	}
	var args []string
	switch runtime.GOOS {
	case "windows":
		return windowsOpen(t, root, "", true)
	case "darwin":
		command = "open"
		args = []string{"-b", bundleID, root}
	case "linux":
		args = []string{root}
		if t == "terminal" {
			args = []string{"--working-directory=" + root}
		}
	default:
		return errors.New("Open in external app is not supported on this OS")
	}
	cmd := exec.Command(command, args...)
	if runtime.GOOS == "linux" {
		if err := cmd.Start(); err != nil {
			return fmt.Errorf("Could not open workspace in %s: %w", t, err)
		}
		go func() { _ = cmd.Wait() }()
		return nil
	}
	if output, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("Could not open workspace in %s: %w %s", t, err, strings.TrimSpace(string(output)))
	}
	return nil
}
