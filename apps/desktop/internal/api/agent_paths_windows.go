package api

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows/registry"
)

func platformAgentPath(p Provider) (string, error) {
	name := strings.Trim(strings.TrimSpace(p.Binary), "\"")
	if strings.HasPrefix(name, "~\\") || strings.HasPrefix(name, "~/") {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		name = filepath.Join(home, name[2:])
	}
	if expanded, err := registry.ExpandString(name); err == nil {
		name = expanded
	}
	if filepath.Base(name) != name {
		if !filepath.IsAbs(name) {
			return "", fmt.Errorf("Use an absolute executable path: %s", name)
		}
		return executable(name)
	}
	for key, value := range p.Env {
		if !strings.EqualFold(key, "PATH") {
			continue
		}
		if expanded, err := registry.ExpandString(value); err == nil {
			value = expanded
		}
		for _, dir := range filepath.SplitList(value) {
			if !filepath.IsAbs(dir) {
				continue
			}
			if path, err := exec.LookPath(filepath.Join(dir, name)); err == nil {
				return path, nil
			}
		}
		return "", fmt.Errorf("%s is not installed on the configured PATH", name)
	}
	return executable(name)
}
