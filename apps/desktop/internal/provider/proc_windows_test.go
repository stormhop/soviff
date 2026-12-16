package provider

import (
	"bufio"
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
	case "parent":
		child := exec.Command(os.Args[0], "-test.run=^TestWindowsAgentProcessFixture$")
		child.Env = append(os.Environ(), "SOVIFF_TEST_JOB_ROLE=child")
		if err := child.Start(); err != nil {
			t.Fatal(err)
		}
		fmt.Println(child.Process.Pid)
		_ = child.Wait()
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
