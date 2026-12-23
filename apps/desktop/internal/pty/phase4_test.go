package pty

import (
	"bytes"
	"context"
	"encoding/binary"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestSnapshotSaveAndColdAttachRestore(t *testing.T) {
	state, c := startTestDaemon(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	shell, args := "/bin/sh", []string(nil)
	if runtime.GOOS == "windows" {
		shell = filepath.Join(os.Getenv("WINDIR"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
		args = []string{"-NoLogo", "-NoProfile"}
	}
	if err := c.Call(ctx, state, "open", Request{Spec: Spec{ID: "snap1", Shell: shell, Args: args, Cwd: state}}, nil); err != nil {
		t.Fatal(err)
	}
	first := "printf 'BEFORE_SNAP\\n'\n"
	if runtime.GOOS == "windows" {
		first = "Write-Output BEFORE_SNAP\r\n"
	}
	if err := c.Call(ctx, state, "input", Request{Spec: Spec{ID: "snap1"}, Data: first}, nil); err != nil {
		t.Fatal(err)
	}

	mux1, err := c.DialMux(ctx, state)
	if err != nil {
		t.Fatal(err)
	}
	var attach [13]byte
	attach[12] = 1
	raw, _ := EncodeMuxFrame(FrameAttach, "snap1", attach[:])
	if err := mux1.WriteRawFrame(raw); err != nil {
		t.Fatal(err)
	}

	var latestOffset uint64
	var seen bytes.Buffer
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) && !bytes.Contains(seen.Bytes(), []byte("BEFORE_SNAP")) {
		fRaw, err := mux1.ReadRawFrame()
		if err != nil {
			t.Fatal(err)
		}
		f, err := DecodeMuxFrame(fRaw)
		if err != nil {
			t.Fatal(err)
		}
		if f.Type == FrameOutput {
			latestOffset = binary.BigEndian.Uint64(f.Payload[:8])
			seen.Write(f.Payload[8:])
		}
	}
	if latestOffset == 0 {
		t.Fatal("did not observe BEFORE_SNAP output")
	}

	// Save serialized screen snapshot at latestOffset.
	snapText := []byte("\x1b[2J\x1b[HBEFORE_SNAP_SERIALIZED")
	savePayload := make([]byte, 12+len(snapText))
	binary.BigEndian.PutUint64(savePayload[0:8], latestOffset)
	binary.BigEndian.PutUint16(savePayload[8:10], 80)
	binary.BigEndian.PutUint16(savePayload[10:12], 24)
	copy(savePayload[12:], snapText)
	raw, _ = EncodeMuxFrame(FrameSaveSnapshot, "snap1", savePayload)
	if err := mux1.WriteRawFrame(raw); err != nil {
		t.Fatal(err)
	}

	// Wait briefly for .snap file to be written, then emit post-snapshot output.
	snapPath := filepath.Join(state, "ptyd", "scrollback", "snap1.snap")
	for range 100 {
		if _, err := os.Stat(snapPath); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := os.Stat(snapPath); err != nil {
		t.Fatalf("snapshot file was not persisted: %v", err)
	}
	mux1.Close()

	last := "printf 'AFTER_SNAP\\n'; exit 0\n"
	if runtime.GOOS == "windows" {
		last = "Write-Output AFTER_SNAP; exit 0\r\n"
	}
	if err := c.Call(ctx, state, "input", Request{Spec: Spec{ID: "snap1"}, Data: last}, nil); err != nil {
		t.Fatal(err)
	}

	// Cold attach (since=0) must receive FrameSnapshot followed by delta containing AFTER_SNAP.
	mux2, err := c.DialMux(ctx, state)
	if err != nil {
		t.Fatal(err)
	}
	defer mux2.Close()
	raw, _ = EncodeMuxFrame(FrameAttach, "snap1", attach[:])
	if err := mux2.WriteRawFrame(raw); err != nil {
		t.Fatal(err)
	}

	var gotSnap []byte
	var delta bytes.Buffer
	for {
		fRaw, err := mux2.ReadRawFrame()
		if err != nil {
			t.Fatal(err)
		}
		f, err := DecodeMuxFrame(fRaw)
		if err != nil {
			t.Fatal(err)
		}
		switch f.Type {
		case FrameSnapshot:
			gotSnap = append([]byte(nil), f.Payload[13:]...)
		case FrameOutput:
			delta.Write(f.Payload[8:])
		case FrameExited:
			if !bytes.Equal(gotSnap, snapText) {
				t.Fatalf("expected snapshot %q, got %q", snapText, gotSnap)
			}
			if !bytes.Contains(delta.Bytes(), []byte("AFTER_SNAP")) {
				t.Fatalf("expected delta output AFTER_SNAP, got %q", delta.String())
			}
			return
		}
	}
}

func TestShellIntegrationZshEmitsOsc7AndOsc133(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Zsh integration is Unix-specific")
	}
	if _, err := os.Stat("/bin/zsh"); err != nil {
		t.Skip("/bin/zsh unavailable")
	}
	state, c := startTestDaemon(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// Use isolated HOME so user's personal ~/.zshrc cannot slow down or interfere with the test.
	home := t.TempDir()
	if err := c.Call(ctx, state, "open", Request{Spec: Spec{
		ID:    "zsh1",
		Shell: "/bin/zsh",
		Cwd:   state,
		Env:   []string{"HOME=" + home},
	}}, nil); err != nil {
		t.Fatal(err)
	}

	mux, err := c.DialMux(ctx, state)
	if err != nil {
		t.Fatal(err)
	}
	defer mux.Close()
	var attach [13]byte
	attach[12] = 1
	raw, _ := EncodeMuxFrame(FrameAttach, "zsh1", attach[:])
	if err := mux.WriteRawFrame(raw); err != nil {
		t.Fatal(err)
	}

	cmd := []byte("printf 'ZDOT=%s\\n' \"${ZDOTDIR:-unset}\"; true; exit 0\n")
	in := make([]byte, 4+len(cmd))
	binary.BigEndian.PutUint32(in[0:4], 1)
	copy(in[4:], cmd)
	raw, _ = EncodeMuxFrame(FrameInput, "zsh1", in)
	if err := mux.WriteRawFrame(raw); err != nil {
		t.Fatal(err)
	}

	var out bytes.Buffer
	for {
		fRaw, err := mux.ReadRawFrame()
		if err != nil {
			t.Fatal(err)
		}
		f, err := DecodeMuxFrame(fRaw)
		if err != nil {
			t.Fatal(err)
		}
		if f.Type == FrameOutput {
			out.Write(f.Payload[8:])
		} else if f.Type == FrameExited {
			break
		}
	}
	text := out.String()
	if !strings.Contains(text, "\x1b]7;file://") {
		t.Fatalf("missing OSC 7 in zsh output: %q", text)
	}
	if !strings.Contains(text, "\x1b]133;A\x07") || !strings.Contains(text, "\x1b]133;C\x07") {
		t.Fatalf("missing OSC 133 A/C in zsh output: %q", text)
	}
	if strings.Contains(text, "shell-integration/zsh") {
		t.Fatalf("wrapper ZDOTDIR leaked into user shell: %q", text)
	}
}

func TestForegroundProcessInspection(t *testing.T) {
	state, c := startTestDaemon(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	shell, args := "/bin/sh", []string(nil)
	if runtime.GOOS == "windows" {
		shell = filepath.Join(os.Getenv("WINDIR"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
		args = []string{"-NoLogo", "-NoProfile"}
	}
	if err := c.Call(ctx, state, "open", Request{Spec: Spec{ID: "fg1", Shell: shell, Args: args, Cwd: state}}, nil); err != nil {
		t.Fatal(err)
	}
	// At idle shell prompt, HasForegroundChild should be false.
	var list []Info
	if err := c.Call(ctx, state, "list", Request{}, &list); err != nil || len(list) != 1 {
		t.Fatalf("list failed: %v %+v", err, list)
	}
	if list[0].HasForegroundChild {
		t.Fatalf("expected idle shell to have HasForegroundChild=false, got %+v", list[0])
	}

	// Launch a foreground child process.
	command := "sleep 30\n"
	if runtime.GOOS == "windows" {
		command = "Start-Process -NoNewWindow -FilePath powershell.exe -ArgumentList '-NoProfile','-Command','Start-Sleep -Seconds 30'\r\n"
	}
	if err := c.Call(ctx, state, "input", Request{Spec: Spec{ID: "fg1"}, Data: command}, nil); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		list = nil
		if err := c.Call(ctx, state, "list", Request{}, &list); err == nil && len(list) == 1 && list[0].HasForegroundChild {
			if runtime.GOOS == "windows" && strings.EqualFold(list[0].ForegroundProcess, "powershell.exe") || runtime.GOOS != "windows" && list[0].ForegroundProcess == "sleep" {
				return
			}
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("expected HasForegroundChild=true while running sleep, last list=%+v", list)
}
