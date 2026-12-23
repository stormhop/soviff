//go:build !windows

package api

import (
	"os"
	"os/exec"
	"syscall"
	"time"
)

const openReadOnlyNoFollow = os.O_RDONLY | syscall.O_NOFOLLOW | syscall.O_NONBLOCK

func setProcessGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

func killProcessGroup(proc *os.Process) error {
	if proc == nil {
		return os.ErrProcessDone
	}
	return syscall.Kill(-proc.Pid, syscall.SIGKILL)
}

func interruptProcessGroup(proc *os.Process) error {
	if proc == nil {
		return os.ErrProcessDone
	}
	return syscall.Kill(-proc.Pid, syscall.SIGTERM)
}

func terminateProcess(pid int) error {
	return syscall.Kill(pid, syscall.SIGTERM)
}

func releaseInterruptedIndex(string, time.Time) {}
