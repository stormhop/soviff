package main

import (
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/api"
)

func relaunchCommand(goos, exe string, args []string, pid int) (string, []string) {
	if goos == "windows" {
		cmdArgs := make([]string, 0, 1+len(args))
		cmdArgs = append(cmdArgs, api.RelaunchArgs(pid)...)
		cmdArgs = append(cmdArgs, args...)
		return exe, cmdArgs
	}
	if goos == "darwin" {
		if idx := strings.Index(exe, ".app/Contents/MacOS/"); idx != -1 {
			bundle := exe[:idx+len(".app")]
			return "sh", []string{
				"-c",
				`trap '' HUP; pid=$1; shift; i=0; while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i+1)); done; open -n "$1"`,
				"_",
				strconv.Itoa(pid),
				bundle,
			}
		}
	}
	cmdArgs := make([]string, 0, 5+len(args))
	cmdArgs = append(
		cmdArgs,
		"-c",
		`trap '' HUP; pid=$1; shift; i=0; while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i+1)); done; exec "$@"`,
		"_",
		strconv.Itoa(pid),
		exe,
	)
	cmdArgs = append(cmdArgs, args...)
	return "sh", cmdArgs
}

func scheduleRestart(quit func()) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	name, cmdArgs := relaunchCommand(runtime.GOOS, exe, os.Args[1:], os.Getpid())
	cmd := exec.Command(name, cmdArgs...)
	cmd.Stdin = nil
	cmd.Stdout = nil
	cmd.Stderr = nil
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() {
		time.Sleep(50 * time.Millisecond)
		quit()
	}()
	return nil
}
