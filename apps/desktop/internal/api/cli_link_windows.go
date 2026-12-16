package api

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

var cliLinkMu sync.Mutex

func pathHasDirectory(list []string, dir string) bool {
	for _, part := range list {
		expanded, err := registry.ExpandString(strings.Trim(part, "\""))
		if err == nil && strings.EqualFold(filepath.Clean(expanded), dir) {
			return true
		}
	}
	return false
}

func settingsCLILink(route, exe, _ string, search []string) (map[string]any, error) {
	cliLinkMu.Lock()
	defer cliLinkMu.Unlock()
	if !filepath.IsAbs(exe) || !strings.EqualFold(filepath.Base(exe), "soviff.exe") || strings.Contains(exe, ";") {
		return nil, errors.New("Expected the absolute path of soviff.exe")
	}
	dir := filepath.Dir(exe)
	mode := uint32(registry.QUERY_VALUE)
	writing := route == "settings/cli/register" || route == "settings/cli/remove"
	if writing {
		mode |= registry.SET_VALUE
	}
	key, err := registry.OpenKey(registry.CURRENT_USER, "Environment", mode)
	if err != nil {
		return nil, err
	}
	defer key.Close()
	raw, kind, err := key.GetStringValue("Path")
	if err != nil && !errors.Is(err, registry.ErrNotExist) {
		return nil, err
	}
	var prefs registry.Key
	if writing {
		prefs, _, err = registry.CreateKey(registry.CURRENT_USER, `Software\Soviff`, mode)
	} else {
		prefs, err = registry.OpenKey(registry.CURRENT_USER, `Software\Soviff`, mode)
		if errors.Is(err, registry.ErrNotExist) {
			return map[string]any{"installed": false, "path": exe, "inPath": pathHasDirectory(search, dir)}, nil
		}
	}
	if err != nil {
		return nil, err
	}
	defer prefs.Close()
	owner, _, err := prefs.GetStringValue("CliDirectory")
	if err != nil && !errors.Is(err, registry.ErrNotExist) {
		return nil, err
	}
	owned := strings.EqualFold(dir, owner)
	present := pathHasDirectory(filepath.SplitList(raw), dir)
	updated := raw
	switch route {
	case "settings/cli/register":
		if !present {
			if owner != "" && !owned {
				return nil, errors.New("Another Soviff installation owns the CLI registration")
			}
			for _, p := range search {
				if _, e := os.Stat(filepath.Join(p, "soviff.exe")); e == nil && !strings.EqualFold(filepath.Clean(p), dir) {
					return nil, errors.New("Another soviff.exe is already on PATH")
				}
			}
			if updated != "" && !strings.HasSuffix(updated, ";") {
				updated += ";"
			}
			updated += dir
			if err = prefs.SetStringValue("CliDirectory", dir); err != nil {
				return nil, err
			}
			owned = true
		}
	case "settings/cli/remove":
		if owned {
			parts := strings.Split(raw, ";")
			for i := len(parts) - 1; i >= 0; i-- {
				if strings.EqualFold(parts[i], dir) {
					updated = strings.Join(append(parts[:i], parts[i+1:]...), ";")
					break
				}
			}
		}
	}
	if updated != raw {
		if kind == registry.EXPAND_SZ {
			err = key.SetExpandStringValue("Path", updated)
		} else {
			err = key.SetStringValue("Path", updated)
		}
		if err != nil {
			if owner == "" {
				_ = prefs.DeleteValue("CliDirectory")
			}
			return nil, err
		}
		env, _ := windows.UTF16PtrFromString("Environment")
		windows.NewLazySystemDLL("user32.dll").NewProc("SendMessageTimeoutW").Call(0xffff, 0x1a, 0, uintptr(unsafe.Pointer(env)), 2, 1000, 0)
	}
	if route == "settings/cli/remove" && owned {
		if err = prefs.DeleteValue("CliDirectory"); err != nil {
			return nil, err
		}
		owned = false
	}
	inPath := pathHasDirectory(filepath.SplitList(updated), dir)
	return map[string]any{"installed": owned && inPath, "path": exe, "inPath": inPath || updated == raw && pathHasDirectory(search, dir)}, nil
}
