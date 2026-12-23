//go:build windows

package api

import (
	"context"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"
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

func releaseInterruptedIndex(repo string, started time.Time) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", "-C", repo, "rev-parse", "--path-format=absolute", "--git-path", "index.lock")
	cmd.Env = gitEnvironment()
	hideCmdWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return
	}
	path := strings.TrimSpace(string(out))
	for range 20 {
		info, err := os.Lstat(path)
		if err != nil || info.ModTime().Before(started.Add(-50*time.Millisecond)) || os.Remove(path) == nil {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
}
