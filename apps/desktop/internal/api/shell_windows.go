package api

import (
	"errors"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func windowsApp(id string) string {
	names := map[string][]string{
		"finder": {"explorer.exe"}, "terminal": {"wt.exe", "pwsh.exe", "powershell.exe", "cmd.exe"},
		"goland": {"goland64.exe", "goland.exe"}, "vscode": {"Code.exe"}, "cursor": {"Cursor.exe"}, "zed": {"Zed.exe"},
	}
	for _, name := range names[id] {
		if path, err := exec.LookPath(name); err == nil {
			return path
		}
		for _, root := range []registry.Key{registry.CURRENT_USER, registry.LOCAL_MACHINE} {
			key, err := registry.OpenKey(root, `Software\Microsoft\Windows\CurrentVersion\App Paths\`+name, registry.QUERY_VALUE)
			if err != nil {
				continue
			}
			path, _, e := key.GetStringValue("")
			key.Close()
			if e == nil {
				path = strings.Trim(path, "\"")
				if info, e := os.Stat(path); e == nil && !info.IsDir() {
					return path
				}
			}
		}
	}
	for _, sub := range map[string][]string{"vscode": {`Microsoft VS Code\Code.exe`}, "zed": {`Zed\Zed.exe`}, "cursor": {`cursor\Cursor.exe`}}[id] {
		for _, base := range []string{filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs"), os.Getenv("ProgramFiles")} {
			if !filepath.IsAbs(base) {
				continue
			}
			path := filepath.Join(base, sub)
			if info, e := os.Stat(path); e == nil && !info.IsDir() {
				return path
			}
		}
	}
	return ""
}

func windowsOpen(target, path, line string, directory bool) error {
	if target == "system" || target == "" || target == "browser" {
		switch strings.ToLower(filepath.Ext(path)) {
		case ".exe", ".bat", ".cmd", ".com", ".msi", ".scr", ".lnk", ".ps1", ".vbs", ".hta", ".url", ".reg", ".pif", ".js", ".jse", ".wsf", ".wsh":
			return errors.New("Open executable files in an editor")
		}
		p, err := windows.UTF16PtrFromString(path)
		if err != nil {
			return err
		}
		return windows.ShellExecute(0, nil, p, nil, nil, windows.SW_SHOWNORMAL)
	}
	binary := windowsApp(target)
	if binary == "" {
		return errors.New("Application not found")
	}
	args := []string{path}
	if target == "finder" && !directory {
		args = []string{"/select,", path}
	}
	if line != "" {
		switch target {
		case "vscode", "cursor":
			args = []string{"--goto", path + ":" + line}
		case "goland":
			args = []string{"--line", line, path}
		case "zed":
			args = []string{path + ":" + line}
		}
	}
	if target == "terminal" {
		args = nil
		if strings.EqualFold(filepath.Base(binary), "wt.exe") {
			args = []string{"-d", path}
		}
	}
	cmd := exec.Command(binary, args...)
	if target == "terminal" {
		cmd.Dir = path
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}
