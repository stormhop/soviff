//go:build windows

package pty

import (
	"os/exec"
	"syscall"
)

const createNoWindow = 0x08000000

func detachProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: createNoWindow,
	}
}
