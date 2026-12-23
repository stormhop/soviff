//go:build windows

package api

import (
	"os"
	"os/exec"
	"syscall"
)

const openReadOnlyNoFollow = os.O_RDONLY

func setProcessGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: createNoWindow,
	}
}

func killProcessGroup(proc *os.Process) error {
	if proc == nil {
		return os.ErrProcessDone
	}
	return proc.Kill()
}

func interruptProcessGroup(proc *os.Process) error {
	return killProcessGroup(proc)
}

func terminateProcess(pid int) error {
	proc, err := os.FindProcess(pid)
	if err != nil {
		return err
	}
	return proc.Kill()
}
