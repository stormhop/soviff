package api

import (
	"context"
	"encoding/json"
	"os/exec"
	"runtime"
	"slices"
	"time"
)

var openInApps = []struct{ id, bundleID, command string }{
	{"finder", "com.apple.finder", "xdg-open"},
	{"terminal", "com.apple.Terminal", "x-terminal-emulator"},
	{"goland", "com.jetbrains.goland", "goland"},
	{"vscode", "com.microsoft.VSCode", "code"},
	{"zed", "dev.zed.Zed", "zed"},
	{"cursor", "com.todesktop.230313mzl4w4u92", "cursor"},
}

func availableOpenInTargets(ctx context.Context) ([]string, error) {
	var installed []string
	if runtime.GOOS == "darwin" {
		const script = `ObjC.import('AppKit')
function run(ids) {
    const workspace = $.NSWorkspace.sharedWorkspace
    return JSON.stringify(ids.filter(id => !workspace.URLForApplicationWithBundleIdentifier(id).isNil()))
}`
		args := []string{"-l", "JavaScript", "-e", script}
		for _, app := range openInApps {
			args = append(args, app.bundleID)
		}
		ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		output, err := exec.CommandContext(ctx, "/usr/bin/osascript", args...).Output()
		if err != nil {
			return nil, err
		}
		if err := json.Unmarshal(output, &installed); err != nil {
			return nil, err
		}
	}
	return openInTargets(runtime.GOOS, installed, exec.LookPath), nil
}

func openInTargets(goos string, installed []string, lookPath func(string) (string, error)) []string {
	targets := []string{}
	for _, app := range openInApps {
		switch goos {
		case "darwin":
			if slices.Contains(installed, app.bundleID) {
				targets = append(targets, app.id)
			}
		case "windows":
			if windowsApp(app.id) != "" {
				targets = append(targets, app.id)
			}
		case "linux":
			if _, err := lookPath(app.command); err == nil {
				targets = append(targets, app.id)
			}
		}
	}
	return targets
}
