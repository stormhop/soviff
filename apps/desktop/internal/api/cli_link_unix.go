//go:build !windows

package api

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
)

func settingsCLILink(route, exe, home string, search []string) (map[string]any, error) {
	var err error
	dir := filepath.Join(home, ".local", "bin")
	systemBin := "/usr/local/bin"
	localTarget, _ := os.Readlink(filepath.Join(dir, "tovvu"))
	systemTarget, _ := os.Readlink(filepath.Join(systemBin, "tovvu"))
	if localTarget != exe && (systemTarget == exe || (!slices.Contains(search, dir) && slices.Contains(search, systemBin))) {
		dir = systemBin
	}
	path := filepath.Join(dir, "tovvu")
	target, _ := os.Readlink(path)
	installed := target == exe
	if route == "settings/cli/register" && !installed {
		if filepath.Base(exe) == "preview" {
			return nil, errors.New("Open Tovvu desktop to register its executable")
		}
		if err = os.MkdirAll(dir, 0755); err == nil {
			err = os.Symlink(exe, path)
		}
		installed = err == nil
	}
	if route == "settings/cli/remove" && installed {
		err = os.Remove(path)
		installed = err != nil
	}
	return map[string]any{"installed": installed, "path": path, "inPath": slices.Contains(search, dir)}, err
}
