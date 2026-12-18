package api

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/cliruntime"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func managedCommand(p Provider) bool {
	return p.Binary == p.Kind || p.Binary == "agy" && isAntigravity(p)
}

func (h *Harness) agentExecutable(p Provider) (string, error) {
	if h != nil && managedCommand(p) {
		if path, _ := h.cliRuntime.Installed(p.Binary); path != "" {
			return path, nil
		}
	}
	path, err := platformAgentPath(p)
	if err != nil {
		return "", err
	}
	if err := provider.ValidateExecutable(path); err != nil {
		return "", fmt.Errorf("%s is installed but cannot be started: %w", p.Name, err)
	}
	return path, nil
}

func (h *Harness) externalCLI(kind string) bool {
	path := localExecutable(kind)
	return path != "" && !h.cliRuntime.Owns(path)
}

func (h *Harness) managedCLIPath() []string {
	var dirs []string
	if h != nil && h.cliRuntime != nil {
		for _, kind := range []string{"claude", "codex", "agy"} {
			if path, _ := h.cliRuntime.Installed(kind); path != "" {
				dirs = append(dirs, filepath.Dir(path))
			}
		}
		if dir := h.cliRuntime.RipgrepDir(); dir != "" {
			dirs = append(dirs, dir)
		}
	}
	return dirs
}

func managedPathEnvironment(current string, dirs []string) []string {
	if len(dirs) == 0 {
		return nil
	}
	return []string{
		"PATH=" + appendPathDirs(current, dirs),
		"SOVIFF_MANAGED_AGENT_PATH=" + strings.Join(dirs, string(os.PathListSeparator)),
	}
}

func appendPathDirs(current string, dirs []string) string {
	existing := filepath.SplitList(current)
	path := existing
	for _, dir := range dirs {
		found := slices.Contains(existing, dir)
		if !found && runtime.GOOS == "windows" {
			found = slices.ContainsFunc(existing, func(item string) bool {
				return strings.EqualFold(filepath.Clean(item), filepath.Clean(dir))
			})
		}
		if !found {
			path = append(path, dir)
		}
	}
	return strings.Join(path, string(os.PathListSeparator))
}

func (h *Harness) managedCLIStatus() map[string]cliruntime.Status {
	status := make(map[string]cliruntime.Status)
	if h.cliRuntime != nil {
		for _, kind := range []string{"codex", "claude", "agy"} {
			if cliruntime.Supported(kind) {
				state := h.cliRuntime.Status(kind)
				state.External = h.externalCLI(kind)
				status[kind] = state
			}
		}
	}
	return status
}

func (h *Harness) startManagedCLI(kind, action string) error {
	if h.cliRuntime == nil {
		return errors.New("Agent runtime is unavailable on this host")
	}
	mode := cliruntime.Install
	if action == "update" {
		mode = cliruntime.Update
	}
	return h.cliRuntime.Start(kind, mode)
}

func (h *Harness) cancelManagedCLI(kind, id string) {
	if h.cliRuntime != nil {
		h.cliRuntime.Cancel(kind, id)
	}
}

func (h *Harness) removeManagedCLI(kind string) error {
	if h.cliRuntime == nil {
		return errors.New("Agent runtime is unavailable on this host")
	}
	return h.cliRuntime.Remove(kind)
}

func (h *Harness) checkManagedCLIs() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.cliRuntime == nil || h.closed {
		return
	}
	if !h.appSettingsLocked().CheckAgentCliUpdates {
		h.cliRuntime.StopAutomatic()
		return
	}
	for _, kind := range []string{"codex", "claude", "agy"} {
		if path, _ := h.cliRuntime.Installed(kind); path != "" {
			_ = h.cliRuntime.Start(kind, cliruntime.Automatic)
		}
	}
}

func (h *Harness) pollManagedCLIs() {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		h.checkManagedCLIs()
		select {
		case <-h.ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
