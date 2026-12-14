package api

import (
	"os"
	"strconv"
	"strings"
	"time"
)

const relaunchAfterFlag = "--relaunch-after="

const relaunchWaitTimeout = 15 * time.Second

func RelaunchArgs(pid int) []string {
	return []string{relaunchAfterFlag + strconv.Itoa(pid)}
}

func TakeRelaunchWait(args []string) ([]string, int) {
	if len(args) < 2 || !strings.HasPrefix(args[1], relaunchAfterFlag) {
		return args, 0
	}
	pid, err := strconv.Atoi(strings.TrimPrefix(args[1], relaunchAfterFlag))
	rest := append([]string{args[0]}, args[2:]...)
	if err != nil || pid <= 0 || pid == os.Getpid() {
		return rest, 0
	}
	return rest, pid
}

func WaitForPreviousInstance(pid int) {
	if pid <= 0 {
		return
	}
	waitForProcessExit(pid, relaunchWaitTimeout)
}
