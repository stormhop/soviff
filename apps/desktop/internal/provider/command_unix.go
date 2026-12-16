//go:build !windows

package provider

import (
	"context"
	"os/exec"
)

func Command(binary string, args ...string) *exec.Cmd {
	return exec.Command(binary, args...)
}

func ValidateExecutable(string) error { return nil }

func CommandContext(ctx context.Context, binary string, args ...string) *exec.Cmd {
	return exec.CommandContext(ctx, binary, args...)
}
