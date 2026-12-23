//go:build !windows

package provider

import (
	"os"
	"os/exec"
	"syscall"
)

func setProcessGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

func killProcessGroup(proc *os.Process) error {
	if proc == nil {
		return os.ErrProcessDone
	}
	return syscall.Kill(-proc.Pid, syscall.SIGKILL)
}

func startAgentProcess(cmd *exec.Cmd) error { return cmd.Start() }

func StartCancellable(cmd *exec.Cmd) (func(), error) { return func() {}, cmd.Start() }
