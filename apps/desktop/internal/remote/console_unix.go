//go:build !windows

package remote

import "os/exec"

func hideConsole(c *exec.Cmd) {}
