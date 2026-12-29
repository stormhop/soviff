package provider

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func TestWindowsAgentProcessFixture(t *testing.T) {
	switch os.Getenv("SOVIFF_TEST_JOB_ROLE") {
	case "launcher":
		child := exec.Command(os.Args[0], "-test.run=^TestWindowsAgentProcessFixture$")
		child.Env = append(os.Environ(), "SOVIFF_TEST_JOB_ROLE=child")
		if err := child.Start(); err != nil {
			t.Fatal(err)
		}
		fmt.Println(child.Process.Pid)
	case "parent":
		child := exec.Command(os.Args[0], "-test.run=^TestWindowsAgentProcessFixture$")
		child.Env = append(os.Environ(), "SOVIFF_TEST_JOB_ROLE=child")
		if err := child.Start(); err != nil {
			t.Fatal(err)
		}
		fmt.Println(child.Process.Pid)
		_ = child.Wait()
	case "crash":
		parent, err := agentParentProcess()
		if err != nil {
			t.Fatal(err)
		}
		child := exec.Command(os.Args[0], "-test.run=^TestWindowsAgentProcessFixture$")
		child.Env = append(os.Environ(), "SOVIFF_TEST_JOB_ROLE=child")
		setProcessGroup(child)
		child.SysProcAttr.CreationFlags |= windows.CREATE_SUSPENDED
		child.SysProcAttr.ParentProcess = parent
		if err := child.Start(); err != nil {
			t.Fatal(err)
		}
		fmt.Println(child.Process.Pid)
		time.Sleep(20 * time.Second)
	case "child":
		time.Sleep(20 * time.Second)
	}
}
func TestAgentShutdownReleasesWindowsProcessTree(t *testing.T) {
	cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestWindowsAgentProcessFixture$")
	cmd.Env = append(os.Environ(), "SOVIFF_TEST_JOB_ROLE=parent")
	setProcessGroup(cmd)
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = startAgentProcess(cmd); err != nil {
		t.Fatal(err)
	}
	defer cmd.Process.Kill()
	reader := bufio.NewScanner(pipe)
	if !reader.Scan() {
		t.Fatal("missing child PID", reader.Err())
	}
	pid, err := strconv.Atoi(reader.Text())
	if err != nil {
		t.Fatal(err)
	}
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(h)
	if err = killProcessGroup(cmd.Process); err != nil {
		t.Fatal(err)
	}
	_ = cmd.Wait()
	if status, e := windows.WaitForSingleObject(h, 5000); e != nil || status != windows.WAIT_OBJECT_0 {
		t.Fatal("child still running", e)
	}
}

func TestCrashDuringAgentStartLeavesNoWindowsProcess(t *testing.T) {
	cmd := exec.Command(os.Args[0], "-test.run=^TestWindowsAgentProcessFixture$")
	cmd.Env = append(os.Environ(), "SOVIFF_TEST_JOB_ROLE=crash")
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer cmd.Process.Kill()
	reader := bufio.NewScanner(out)
	if !reader.Scan() {
		t.Fatal("missing child PID", reader.Err())
	}
	pid, err := strconv.Atoi(reader.Text())
	if err != nil {
		t.Fatal(err)
	}
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(h)
	if status, _ := windows.WaitForSingleObject(h, 200); status == windows.WAIT_OBJECT_0 {
		t.Fatal("suspended child exited before the crash")
	}
	if err = cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = cmd.Wait()
	if status, e := windows.WaitForSingleObject(h, 5000); e != nil || status != windows.WAIT_OBJECT_0 {
		t.Fatal("a suspended agent outlived the app", e)
	}
}

func TestCancellableProcessReleasesWindowsProcessTree(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestWindowsAgentProcessFixture$")
	cmd.Env = append(os.Environ(), "SOVIFF_TEST_JOB_ROLE=parent")
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	release, err := StartCancellable(cmd)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	reader := bufio.NewScanner(pipe)
	if !reader.Scan() {
		t.Fatal("missing child PID", reader.Err())
	}
	pid, err := strconv.Atoi(reader.Text())
	if err != nil {
		t.Fatal(err)
	}
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(h)
	cancel()
	_ = cmd.Wait()
	if status, e := windows.WaitForSingleObject(h, 5000); e != nil || status != windows.WAIT_OBJECT_0 {
		t.Fatal("child still running", e)
	}
}

func TestCancellableProcessKeepsBackgroundChildrenAfterExit(t *testing.T) {
	cmd := exec.Command(os.Args[0], "-test.run=^TestWindowsAgentProcessFixture$")
	cmd.Env = append(os.Environ(), "SOVIFF_TEST_JOB_ROLE=launcher")
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	release, err := StartCancellable(cmd)
	if err != nil {
		t.Fatal(err)
	}
	reader := bufio.NewScanner(out)
	if !reader.Scan() {
		t.Fatal("missing child PID", reader.Err())
	}
	pid, err := strconv.Atoi(reader.Text())
	if err != nil {
		t.Fatal(err)
	}
	child, err := os.FindProcess(pid)
	if err != nil {
		t.Fatal(err)
	}
	defer child.Kill()
	_ = cmd.Wait()
	release()
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		t.Fatal("background child was closed", err)
	}
	defer windows.CloseHandle(h)
	if status, _ := windows.WaitForSingleObject(h, 500); status == windows.WAIT_OBJECT_0 {
		t.Fatal("background child was closed")
	}
}
