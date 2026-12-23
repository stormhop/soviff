//go:build windows

package pty

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/localipc"
)

func TestMain(m *testing.M) {
	if len(os.Args) == 3 && os.Args[1] == "--ptyd" {
		if err := Serve(os.Args[2]); err != nil {
			os.Exit(1)
		}
		return
	}
	os.Exit(m.Run())
}

func awaitOutput(t *testing.T, s *session, text string) {
	t.Helper()
	for deadline := time.Now().Add(90 * time.Second); ; time.Sleep(25 * time.Millisecond) {
		s.Lock()
		b, _ := s.read(0, s.used)
		s.Unlock()
		if strings.Contains(string(b), text) {
			return
		}
		if time.Now().After(deadline) {
			s.stop()
			t.Fatalf("terminal did not print %q: %q", text, b)
		}
	}
}

func TestConPTYOutputResizeAndExit(t *testing.T) {
	shell := os.Getenv("COMSPEC")
	if shell == "" {
		t.Skip("COMSPEC is unavailable")
	}
	s, err := start(Spec{ID: "conpty", Shell: shell, Args: []string{"/d", "/q"}, Cwd: t.TempDir()}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.action("resize", "", 100, 35); err != nil {
		s.stop()
		t.Fatal(err)
	}
	if err = s.enqueueWrite([]byte("echo conpty-ready\r\nexit 7\r\n")); err != nil {
		s.stop()
		t.Fatal(err)
	}
	select {
	case <-s.done:
	case <-time.After(90 * time.Second):
		s.stop()
		t.Fatal("shell did not exit")
	}
	s.Lock()
	defer s.Unlock()
	b, _ := s.read(0, s.used)
	if !s.info.Exited || s.info.Code != 7 || !strings.Contains(strings.ToLower(string(b)), "conpty-ready") {
		t.Fatal(s.info, string(b))
	}
}

func TestConPTYUnicodeWorkingDirectory(t *testing.T) {
	shell := filepath.Join(os.Getenv("WINDIR"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	if _, err := os.Stat(shell); err != nil {
		t.Skip("Windows PowerShell is unavailable")
	}
	cwd := filepath.Join(t.TempDir(), "Проект с пробелами")
	if err := os.MkdirAll(cwd, 0700); err != nil {
		t.Fatal(err)
	}
	s, err := start(Spec{ID: "unicode-cwd", Shell: shell, Args: []string{"-NoLogo", "-NoProfile", "-Command", "Write-Output (Split-Path -Leaf $PWD.Path); exit 0"}, Cwd: cwd}, nil)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-s.done:
	case <-time.After(90 * time.Second):
		s.stop()
		t.Fatal("PowerShell did not exit in a Unicode working directory")
	}
	s.Lock()
	defer s.Unlock()
	b, _ := s.read(0, s.used)
	if !strings.Contains(string(b), filepath.Base(cwd)) {
		t.Fatal(string(b), cwd)
	}
}

func TestConPTYInputAndCommandLine(t *testing.T) {
	shell := os.Getenv("COMSPEC")
	if shell == "" {
		t.Skip("COMSPEC is unavailable")
	}
	s, err := start(Spec{ID: "interactive", Shell: shell, Args: []string{"/q"}, Cwd: t.TempDir()}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.stop)
	if err = s.enqueueWrite([]byte("echo Soviff input passed\r\nexit 7\r\n")); err != nil {
		t.Fatal(err)
	}
	select {
	case <-s.done:
	case <-time.After(90 * time.Second):
		t.Fatal("interactive shell did not exit")
	}
	s.Lock()
	defer s.Unlock()
	b, _ := s.read(0, s.used)
	if s.info.Code != 7 || !strings.Contains(string(b), "Soviff input passed") {
		t.Fatal(s.info, string(b))
	}
}

func TestConPTYStopKillsItsProcessTree(t *testing.T) {
	shell := filepath.Join(os.Getenv("WINDIR"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	if _, err := os.Stat(shell); err != nil {
		t.Skip("Windows PowerShell is unavailable")
	}
	s, err := start(Spec{ID: "process-tree", Shell: shell, Args: []string{"-NoLogo", "-NoProfile"}, Cwd: t.TempDir()}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if s.info.PID <= 0 || s.info.PID == os.Getpid() {
		t.Fatal("invalid child process id", s.info.PID)
	}
	awaitOutput(t, s, "PS ")
	if err = s.enqueueWrite([]byte("Start-Process -NoNewWindow powershell.exe -ArgumentList '-NoProfile -Command Start-Sleep -Seconds 30'\r\n")); err != nil {
		s.stop()
		t.Fatal(err)
	}
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) {
		s.Lock()
		_, child := s.inspectForeground()
		s.Unlock()
		if child {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	s.Lock()
	_, child := s.inspectForeground()
	s.Unlock()
	if !child {
		s.stop()
		t.Fatal("terminal child process did not appear in its job")
	}
	s.stop()
	select {
	case <-s.done:
	case <-time.After(time.Second):
		t.Fatal("terminal process tree was not closed")
	}
}

func TestConPTYCtrlCAndWait(t *testing.T) {
	shell := filepath.Join(os.Getenv("WINDIR"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	if _, err := os.Stat(shell); err != nil {
		t.Skip("Windows PowerShell is unavailable")
	}
	s, err := start(Spec{ID: "interrupt", Shell: shell, Args: []string{"-NoLogo", "-NoProfile"}, Cwd: t.TempDir()}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.stop)
	awaitOutput(t, s, "PS ")
	if err = s.enqueueWrite([]byte("Write-Output ('inter' + 'rupt'); Start-Sleep -Seconds 300\r\n")); err != nil {
		t.Fatal(err)
	}
	awaitOutput(t, s, "interrupt")
	if err = s.action("input", string([]byte{3}), 0, 0); err != nil {
		t.Fatal(err)
	}
	timeout := time.After(90 * time.Second)
	for exited := false; !exited; {
		_ = s.enqueueWrite([]byte("exit 0\r\n"))
		select {
		case <-s.done:
			exited = true
		case <-time.After(time.Second):
		case <-timeout:
			s.Lock()
			b, _ := s.read(0, s.used)
			s.Unlock()
			t.Fatalf("PowerShell did not complete after Ctrl+C: %q", b)
		}
	}
	s.Lock()
	defer s.Unlock()
	if !s.info.Exited || s.info.Code != 0 {
		t.Fatal(s.info)
	}
}

func TestWindowsDaemonReconnectAndVersion(t *testing.T) {
	state := t.TempDir()
	stopped := make(chan error, 1)
	go func() { stopped <- Serve(state) }()
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	ready := false
	for i := 0; i < 100; i++ {
		c, e := localipc.Dial(ctx, localipc.Name(state, "ptyd"))
		if e == nil {
			c.Close()
			ready = true
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !ready {
		t.Fatal("terminal daemon did not start")
	}
	var client Client
	shell := filepath.Join(os.Getenv("WINDIR"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	if err := client.Call(ctx, state, "open", Request{Spec: Spec{ID: "warm", Shell: shell, Args: []string{"-NoLogo", "-NoProfile", "-Command", "Write-Output ready"}, Cwd: filepath.Clean(state)}}, nil); err != nil {
		t.Fatal(err)
	}
	var sessions []Info
	if err := client.Call(ctx, state, "list", Request{}, &sessions); err != nil || len(sessions) != 1 {
		t.Fatal(sessions, err)
	}
	if err := client.Call(ctx, state, "shutdown", Request{}, nil); err != nil {
		t.Fatal(err)
	}
	if err := <-stopped; err != nil {
		t.Fatal(err)
	}
}
