//go:build windows

package provider

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

var npmShimLine = regexp.MustCompile(`(?i)"%_prog%"\s+"%dp0%\\([^"\r\n]+\.(?:js|cjs|mjs))"\s+%\*`)

func Command(binary string, args ...string) *exec.Cmd {
	return CommandContext(context.Background(), binary, args...)
}

func ValidateExecutable(binary string) error {
	if strings.EqualFold(filepath.Ext(binary), ".cmd") {
		if _, _, err := resolveNodeShim(binary); err != nil {
			return errors.New("Windows CLI shim is unsupported. Install its native executable or a standard npm shim and Node.js")
		}
		return nil
	}
	if strings.EqualFold(filepath.Ext(binary), ".bat") || strings.EqualFold(filepath.Ext(binary), ".ps1") {
		return errors.New("Windows batch and PowerShell scripts are not supported as agent executables. Select a native executable or standard npm shim")
	}
	return nil
}

func CommandContext(ctx context.Context, binary string, args ...string) *exec.Cmd {
	ext := strings.ToLower(filepath.Ext(binary))
	if ext != ".cmd" {
		return exec.CommandContext(ctx, binary, args...)
	}
	node, entrypoint, err := resolveNodeShim(binary)
	if err != nil {
		return &exec.Cmd{Path: binary, Args: append([]string{binary}, args...), Err: err}
	}
	return exec.CommandContext(ctx, node, append([]string{entrypoint}, args...)...)
}

func resolveNodeShim(binary string) (string, string, error) {
	data, err := os.ReadFile(binary)
	if err != nil {
		return "", "", err
	}
	lower := strings.ToLower(string(data))
	if !strings.Contains(lower, ":find_dp0") || !strings.Contains(lower, "endlocal & goto #_undefined_#") {
		return "", "", errors.New("Unsupported command shim format")
	}
	var entrypoint string
	for _, line := range strings.Split(string(data), "\n") {
		match := npmShimLine.FindStringSubmatch(strings.TrimSuffix(line, "\r"))
		if match == nil {
			continue
		}
		entrypoint = filepath.Join(filepath.Dir(binary), filepath.FromSlash(strings.ReplaceAll(match[1], "\\", "/")))
		break
	}
	if entrypoint == "" {
		return "", "", errors.New("Unsupported command shim")
	}
	if info, err := os.Stat(entrypoint); err != nil || !info.Mode().IsRegular() {
		return "", "", errors.New("npm shim entrypoint is unavailable")
	}
	node := filepath.Join(filepath.Dir(binary), "node.exe")
	if info, err := os.Stat(node); err != nil || !info.Mode().IsRegular() {
		node, err = exec.LookPath("node.exe")
		if err != nil {
			for _, dir := range []string{
				filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "nodejs"),
				filepath.Join(os.Getenv("LOCALAPPDATA"), "Volta", "bin"),
				filepath.Join(os.Getenv("ProgramFiles"), "nodejs"),
			} {
				candidate := filepath.Join(dir, "node.exe")
				if info, statErr := os.Stat(candidate); statErr == nil && info.Mode().IsRegular() {
					node, err = candidate, nil
					break
				}
			}
		}
	}
	if err != nil {
		return "", "", errors.New("Node.js is required to run this npm CLI shim")
	}
	return node, entrypoint, nil
}
