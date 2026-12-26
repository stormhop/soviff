package provider

import (
	"context"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"
)

func environmentPath(env []string) string {
	for _, pair := range slices.Backward(env) {
		if key, value, ok := strings.Cut(pair, "="); ok && (key == "PATH" || runtime.GOOS == "windows" && strings.EqualFold(key, "PATH")) {
			return value
		}
	}
	return ""
}

func lookCommand(name string, env []string) string {
	if strings.ContainsRune(name, filepath.Separator) || strings.Contains(name, "/") {
		return name
	}
	for _, dir := range filepath.SplitList(environmentPath(env)) {
		if dir == "" {
			continue
		}
		if path, err := exec.LookPath(filepath.Join(dir, name)); err == nil {
			return path
		}
	}
	return name
}

func HelperCommand(ctx context.Context, name string, args, env []string, extra map[string]string) (*exec.Cmd, func()) {
	merged := slices.Clone(env)
	for _, key := range slices.Sorted(maps.Keys(extra)) {
		merged = append(merged, key+"="+extra[key])
	}
	cmd := CommandContext(ctx, lookCommand(name, merged), args...)
	cmd.Env = merged
	if home, err := os.UserHomeDir(); err == nil {
		cmd.Dir = home
	}
	setProcessGroup(cmd)
	kill := func() error { return killProcessGroup(cmd.Process) }
	cmd.Cancel = kill
	cmd.WaitDelay = 2 * time.Second
	return cmd, func() { _ = kill() }
}
