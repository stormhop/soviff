package pty

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestMuxFrameRoundTrip(t *testing.T) {
	raw, err := EncodeMuxFrame(FrameOutput, "term-123", []byte("hello"))
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := WriteLengthPrefixed(&buf, raw); err != nil {
		t.Fatal(err)
	}
	gotRaw, err := ReadLengthPrefixed(&buf)
	if err != nil {
		t.Fatal(err)
	}
	frame, err := DecodeMuxFrame(gotRaw)
	if err != nil {
		t.Fatal(err)
	}
	if frame.Type != FrameOutput || frame.ID != "term-123" || string(frame.Payload) != "hello" {
		t.Fatalf("unexpected frame: %+v", frame)
	}
	if _, err := DecodeMuxFrame([]byte{99, FrameOutput, 1, 'a'}); err == nil {
		t.Fatal("accepted unsupported version")
	}
	if _, err := DecodeMuxFrame([]byte{MuxProtocolVersion, FrameOutput, 5, 'a'}); err == nil {
		t.Fatal("accepted truncated ID")
	}
}

func TestFlowControlHysteresisAndSafetyValve(t *testing.T) {
	now := time.Now()
	c := &flowConsumer{visible: true, sentOffset: 0, ackOffset: 0, lastAckAt: now}
	s := &session{consumers: map[*flowConsumer]struct{}{c: {}}}

	if s.shouldPauseLocked(now) {
		t.Fatal("should not pause with 0 inflight")
	}
	c.sentOffset = HighWatermark
	if !s.shouldPauseLocked(now) {
		t.Fatal("should pause at HighWatermark")
	}
	// Hysteresis: still paused between LowWatermark and HighWatermark.
	c.ackOffset = HighWatermark - LowWatermark - 1
	if !s.shouldPauseLocked(now) {
		t.Fatal("should stay paused above LowWatermark")
	}
	// Resume once inflight drops to LowWatermark.
	c.ackOffset = HighWatermark - LowWatermark
	if s.shouldPauseLocked(now) {
		t.Fatal("should resume at LowWatermark")
	}
	// Safety valve: stalled visible consumer stops blocking after AckStallTimeout.
	c.sentOffset = c.ackOffset + HighWatermark
	if !s.shouldPauseLocked(now) {
		t.Fatal("expected pause before stall timeout")
	}
	if s.shouldPauseLocked(now.Add(AckStallTimeout)) {
		t.Fatal("expected safety valve to unpause after AckStallTimeout")
	}
	// Hidden consumer never pauses PTY reads.
	c.visible = false
	if s.shouldPauseLocked(now) {
		t.Fatal("hidden consumer must not pause PTY reads")
	}
	// Stopping session never stays paused.
	c.visible = true
	s.stopping = true
	if s.shouldPauseLocked(now) {
		t.Fatal("stopping session must not pause PTY reads")
	}
}

func TestWriteDrainerOverflowDoesNotBlock(t *testing.T) {
	s := &session{}
	s.writeCond = sync.NewCond(&s.writeMu)
	big := make([]byte, MaxWritePending)
	if err := s.enqueueWrite(big); err != nil {
		t.Fatalf("unexpected error filling write buffer: %v", err)
	}
	if err := s.enqueueWrite([]byte("x")); !errors.Is(err, ErrWriteBufferFull) {
		t.Fatalf("expected ErrWriteBufferFull, got %v", err)
	}
}

func startTestDaemon(t *testing.T) (string, *Client) {
	t.Helper()
	state, err := os.MkdirTemp(testcli.ShortTempDir(), "pty-mux-test-")
	if err != nil {
		t.Fatal(err)
	}
	stopped := make(chan error, 1)
	go func() { stopped <- Serve(state) }()
	for range 100 {
		if DaemonAvailable(state) {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	c := &Client{}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = c.Call(ctx, state, "shutdown", Request{}, nil)
		select {
		case <-stopped:
		case <-time.After(5 * time.Second):
		}
		_ = os.RemoveAll(state)
	})
	return state, c
}

func TestMuxAttachInputOutputResizeExit(t *testing.T) {
	state, c := startTestDaemon(t)
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()

	shell, args := "/bin/sh", []string(nil)
	if runtime.GOOS == "windows" {
		shell = filepath.Join(os.Getenv("WINDIR"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
		args = []string{"-NoLogo", "-NoProfile"}
	}
	if err := c.Call(ctx, state, "open", Request{Spec: Spec{ID: "m1", Shell: shell, Args: args, Cwd: state}}, nil); err != nil {
		t.Fatal(err)
	}
	mux, err := c.DialMux(ctx, state)
	if err != nil {
		t.Fatal(err)
	}
	defer mux.Close()

	// ATTACH (since=0, cols=100, rows=30, visible=1)
	var attachPayload [13]byte
	binary.BigEndian.PutUint64(attachPayload[0:8], 0)
	binary.BigEndian.PutUint16(attachPayload[8:10], 100)
	binary.BigEndian.PutUint16(attachPayload[10:12], 30)
	attachPayload[12] = 1
	raw, _ := EncodeMuxFrame(FrameAttach, "m1", attachPayload[:])
	if err := mux.WriteRawFrame(raw); err != nil {
		t.Fatal(err)
	}

	// INPUT
	cmd := []byte("stty size; printf 'MUX_OK\\n'; exit 9\n")
	if runtime.GOOS == "windows" {
		cmd = []byte("Write-Output MUX_OK; exit 9\r\n")
	}
	inPayload := make([]byte, 4+len(cmd))
	binary.BigEndian.PutUint32(inPayload[0:4], 1)
	copy(inPayload[4:], cmd)
	raw, _ = EncodeMuxFrame(FrameInput, "m1", inPayload)
	if err := mux.WriteRawFrame(raw); err != nil {
		t.Fatal(err)
	}

	var out bytes.Buffer
	exitCode := -1
	deadline := time.Now().Add(75 * time.Second)
	for time.Now().Before(deadline) {
		frameRaw, err := mux.ReadRawFrame()
		if err != nil {
			t.Fatal(err)
		}
		f, err := DecodeMuxFrame(frameRaw)
		if err != nil {
			t.Fatal(err)
		}
		if f.ID != "m1" {
			continue
		}
		if f.Type == FrameOutput {
			endOffset := binary.BigEndian.Uint64(f.Payload[:8])
			out.Write(f.Payload[8:])
			var ackP [8]byte
			binary.BigEndian.PutUint64(ackP[:], endOffset)
			ackRaw, _ := EncodeMuxFrame(FrameAck, "m1", ackP[:])
			_ = mux.WriteRawFrame(ackRaw)
		} else if f.Type == FrameExited {
			exitCode = int(int32(binary.BigEndian.Uint32(f.Payload[:4])))
			break
		}
	}
	if exitCode != 9 {
		t.Fatalf("expected exit code 9, got %d (output: %q)", exitCode, out.String())
	}
	if !bytes.Contains(out.Bytes(), []byte("MUX_OK")) || (runtime.GOOS != "windows" && !bytes.Contains(out.Bytes(), []byte("30 100"))) {
		t.Fatalf("unexpected mux output: %q", out.String())
	}
}

func TestMuxUnhideKeepsHiddenOutput(t *testing.T) {
	state, c := startTestDaemon(t)
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()

	shell, args := "/bin/sh", []string(nil)
	if runtime.GOOS == "windows" {
		shell = filepath.Join(os.Getenv("WINDIR"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
		args = []string{"-NoLogo", "-NoProfile"}
	}
	if err := c.Call(ctx, state, "open", Request{Spec: Spec{ID: "h1", Shell: shell, Args: args, Cwd: state}}, nil); err != nil {
		t.Fatal(err)
	}
	mux, err := c.DialMux(ctx, state)
	if err != nil {
		t.Fatal(err)
	}
	defer mux.Close()

	// ATTACH hidden (visible=0)
	var attachPayload [13]byte
	attachPayload[12] = 0
	raw, _ := EncodeMuxFrame(FrameAttach, "h1", attachPayload[:])
	if err := mux.WriteRawFrame(raw); err != nil {
		t.Fatal(err)
	}

	// Trigger ~200 KiB of output and exit via HTTP input while mux subscriber is hidden.
	data := "echo HEAD_MARKER; head -c 200000 /dev/zero | tr '\\0' 'A'; printf '\\nTAIL_MARKER\\n'; exit 0\n"
	if runtime.GOOS == "windows" {
		data = "Write-Output HEAD_MARKER; Write-Output ('A' * 200000); Write-Output TAIL_MARKER; exit 0\r\n"
	}
	if err := c.Call(ctx, state, "input", Request{
		Spec: Spec{ID: "h1"},
		Data: data,
	}, nil); err != nil {
		t.Fatal(err)
	}
	var code int
	if err := c.Call(ctx, state, "wait", Request{Spec: Spec{ID: "h1"}}, &code); err != nil || code != 0 {
		t.Fatalf("wait failed: err=%v code=%d", err, code)
	}

	visRaw, _ := EncodeMuxFrame(FrameVisibility, "h1", []byte{1})
	if err := mux.WriteRawFrame(visRaw); err != nil {
		t.Fatal(err)
	}

	var output bytes.Buffer
	for {
		frameRaw, err := mux.ReadRawFrame()
		if err != nil {
			t.Fatal(err)
		}
		f, err := DecodeMuxFrame(frameRaw)
		if err != nil {
			t.Fatal(err)
		}
		switch f.Type {
		case FrameReset:
			t.Fatal("unhiding must not reset a terminal whose output is still buffered")
		case FrameOutput:
			output.Write(f.Payload[8:])
		case FrameExited:
			for _, marker := range []string{"HEAD_MARKER", "TAIL_MARKER"} {
				if !bytes.Contains(output.Bytes(), []byte(marker)) {
					t.Fatalf("missing %s in %d bytes", marker, output.Len())
				}
			}
			if output.Len() < 200000 {
				t.Fatalf("hidden output was truncated to %d bytes", output.Len())
			}
			return
		}
	}
}

func TestMuxUnhideReplaysWholeBufferAfterOverflow(t *testing.T) {
	d := &daemon{sessions: map[string]*session{}}
	s := &session{history: make([]byte, 300000), change: make(chan struct{}), done: make(chan struct{})}
	d.sessions["h2"] = s
	server, client := net.Pipe()
	defer client.Close()
	_ = client.SetDeadline(time.Now().Add(5 * time.Second))
	go d.serveMuxConn(server, bufio.NewReader(server))
	mux := &MuxConn{conn: client, br: bufio.NewReader(client)}
	send := func(typ uint8, payload []byte) {
		raw, err := EncodeMuxFrame(typ, "h2", payload)
		if err != nil {
			t.Fatal(err)
		}
		if err := mux.WriteRawFrame(raw); err != nil {
			t.Fatal(err)
		}
	}
	send(FrameAttach, make([]byte, 13))
	send(FramePing, nil)
	if _, err := mux.ReadRawFrame(); err != nil {
		t.Fatal(err)
	}
	s.Lock()
	s.append(bytes.Repeat([]byte("x"), 400000))
	s.signal()
	s.Unlock()
	send(FrameVisibility, []byte{1})
	received, reset := 0, false
	for received < 300000 {
		raw, err := mux.ReadRawFrame()
		if err != nil {
			t.Fatal(err)
		}
		f, err := DecodeMuxFrame(raw)
		if err != nil {
			t.Fatal(err)
		}
		switch f.Type {
		case FrameReset:
			reset = true
			if start := binary.BigEndian.Uint64(f.Payload[:8]); start != 100000 {
				t.Fatalf("replay starts at %d", start)
			}
			if end := binary.BigEndian.Uint64(f.Payload[9:]); end != 400000 {
				t.Fatalf("replay ends at %d", end)
			}
		case FrameOutput:
			received += len(f.Payload) - 8
		}
	}
	if !reset {
		t.Fatal("expected a reset when hidden output overflowed the buffer")
	}
}

func TestUpdatePreservesTerminalSessions(t *testing.T) {
	d := &daemon{sessions: map[string]*session{"running": {}}}
	if _, err := d.run("shutdown-if-idle", Request{}); err == nil || d.draining {
		t.Fatal("closed running terminal")
	}
	d.sessions["running"].info.Exited = true
	if _, err := d.run("shutdown-if-idle", Request{}); err != nil || !d.draining {
		t.Fatal(err)
	}
	if len(d.sessions) != 1 {
		t.Fatal("lost scrollback on update")
	}
	if _, err := d.run("open", Request{Spec: Spec{ID: "new"}}); err == nil {
		t.Fatal("started terminal during update")
	}
}
