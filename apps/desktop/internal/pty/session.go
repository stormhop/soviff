//go:build !windows

package pty

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	native "github.com/creack/pty"
	"golang.org/x/sys/unix"
)

const (
	HighWatermark int64 = 256 << 10 // 256 KiB unacked visible output pauses PTY reads
	LowWatermark  int64 = 64 << 10
)

type flowConsumer struct {
	visible    bool
	sentOffset int64
	ackOffset  int64
	lastAckAt  time.Time
}

type session struct {
	accountMove     *terminalAccountMove
	inputGeneration uint64
	savedOffset     int64
	savedTitle      string
	savedExit       bool
	saved           bool
	reader          sync.Mutex
	foregroundPID   int
	sync.Mutex
	info        Info
	history     []byte
	start, used int
	file        *os.File
	pid         int
	change      chan struct{}
	done        chan struct{}

	// End-to-end flow control state (protected by session.Mutex)
	consumers map[*flowConsumer]struct{}
	paused    bool
	stopping  bool
	flowCh    chan struct{}

	// Serialized screen snapshot (protected by session.Mutex)
	snap *screenSnapshot

	// Non-blocking write drainer state
	writeMu     sync.Mutex
	writeCond   *sync.Cond
	writeBuf    []byte
	writeClosed bool
	writeDone   chan struct{}
}

func (s *session) initFlow() {
	if s.flowCh == nil {
		s.flowCh = make(chan struct{}, 1)
	}
	if s.consumers == nil {
		s.consumers = map[*flowConsumer]struct{}{}
	}
}

func (s *session) startWriteDrainer() {
	s.writeMu.Lock()
	s.writeClosed = false
	s.writeBuf = nil
	s.writeCond = sync.NewCond(&s.writeMu)
	done := make(chan struct{})
	s.writeDone = done
	f := s.file
	s.writeMu.Unlock()

	go func() {
		defer close(done)
		for {
			s.writeMu.Lock()
			for len(s.writeBuf) == 0 && !s.writeClosed {
				s.writeCond.Wait()
			}
			if s.writeClosed && len(s.writeBuf) == 0 {
				s.writeMu.Unlock()
				return
			}
			chunk := s.writeBuf
			s.writeBuf = nil
			s.writeMu.Unlock()

			for len(chunk) > 0 {
				n, err := f.Write(chunk)
				if n > 0 {
					chunk = chunk[n:]
				}
				if err != nil {
					if errors.Is(err, syscall.EINTR) {
						continue
					}
					s.writeMu.Lock()
					s.writeClosed = true
					s.writeBuf = nil
					s.writeMu.Unlock()
					return
				}
				if n == 0 {
					return
				}
			}
		}
	}()
}

func (s *session) stopWriteDrainer() {
	s.writeMu.Lock()
	if s.writeCond == nil {
		s.writeMu.Unlock()
		return
	}
	s.writeClosed = true
	s.writeBuf = nil
	s.writeCond.Broadcast()
	s.writeMu.Unlock()
}

func (s *session) enqueueWrite(data []byte) error {
	if len(data) == 0 {
		return nil
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.writeCond == nil || s.writeClosed {
		return errors.New("Terminal input is closed")
	}
	if len(s.writeBuf)+len(data) > MaxWritePending {
		return ErrWriteBufferFull
	}
	s.writeBuf = append(s.writeBuf, data...)
	s.writeCond.Signal()
	return nil
}

func (s *session) registerConsumer(c *flowConsumer) {
	s.Lock()
	s.initFlow()
	s.consumers[c] = struct{}{}
	s.Unlock()
	s.signalFlow()
}

func (s *session) unregisterConsumer(c *flowConsumer) {
	s.Lock()
	delete(s.consumers, c)
	s.Unlock()
	s.signalFlow()
}

func (s *session) signalFlow() {
	s.Lock()
	ch := s.flowCh
	s.Unlock()
	if ch == nil {
		return
	}
	select {
	case ch <- struct{}{}:
	default:
	}
}

func (s *session) shouldPauseLocked(now time.Time) bool {
	if s.info.Exited || s.stopping || len(s.consumers) == 0 {
		s.paused = false
		return false
	}
	anyVisible := false
	exceededHigh := false
	aboveLow := false
	for c := range s.consumers {
		if !c.visible {
			continue
		}
		anyVisible = true
		if !c.lastAckAt.IsZero() && now.Sub(c.lastAckAt) >= AckStallTimeout {
			continue
		}
		inflight := c.sentOffset - c.ackOffset
		if inflight >= HighWatermark {
			exceededHigh = true
		}
		if inflight > LowWatermark {
			aboveLow = true
		}
	}
	if !anyVisible {
		s.paused = false
		return false
	}
	if s.paused {
		if !aboveLow {
			s.paused = false
		}
	} else if exceededHigh {
		s.paused = true
	}
	return s.paused
}

func (s *session) signal() { close(s.change); s.change = make(chan struct{}) }
func (s *session) append(p []byte) {
	s.info.Offset += int64(len(p))
	size := len(s.history)
	if len(p) >= size {
		copy(s.history, p[len(p)-size:])
		s.start = 0
		s.used = size
		return
	}
	at := (s.start + s.used) % size
	n := copy(s.history[at:], p)
	copy(s.history, p[n:])
	s.start = (s.start + max(0, s.used+len(p)-size)) % size
	s.used = min(size, s.used+len(p))
}
func (s *session) read(off int64, limit int) ([]byte, int64) {
	off = max(off, s.info.Offset-int64(s.used))
	off = min(off, s.info.Offset)
	n := min(int(s.info.Offset-off), limit)
	b := make([]byte, n)
	at := (s.start + s.used - int(s.info.Offset-off)) % len(s.history)
	k := copy(b, s.history[at:])
	copy(b[k:], s.history)
	return b, off + int64(n)
}
func (s *session) earliestOffsetLocked() int64 {
	return s.info.Offset - int64(s.used)
}
func capacity(rows int) int {
	if rows <= 0 {
		rows = 10000
	}
	return min(rows, 100000) * 210
}
func start(spec Spec, notify func(Event), stateDir ...string) (*session, error) {
	shell := spec.Shell
	if shell == "" {
		shell = os.Getenv("SHELL")
	}
	if shell == "" {
		shell = "/bin/sh"
	}
	if !filepath.IsAbs(shell) {
		return nil, errors.New("Shell must be an absolute path")
	}
	args := spec.Args
	if args == nil {
		args = []string{"-l"}
	}
	var integrationEnv []string
	if spec.Script == "" && len(stateDir) > 0 && stateDir[0] != "" {
		integrationEnv, args = shellIntegrationSetup(stateDir[0], shell, args)
	}
	cmd := exec.Command(shell, args...)
	if spec.Script != "" {
		cmd = exec.Command("/bin/bash", "-e", "-c", spec.Script)
	}
	cmd.Dir = spec.Cwd
	cmd.Env = append(cmd.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Soviff", "SOVIFF_WORKSPACE_PATH="+spec.Cwd, "SOVIFF_TERMINAL_ID="+spec.ID)
	if os.Getenv("LANG") == "" {
		cmd.Env = append(cmd.Env, "LANG=en_US.UTF-8")
	}
	cmd.Env = append(cmd.Env, integrationEnv...)
	cmd.Env = append(cmd.Env, spec.Env...)
	var logFile *os.File
	if spec.Log != "" {
		if err := os.MkdirAll(filepath.Dir(spec.Log), 0700); err != nil {
			return nil, err
		}
		var err error
		logFile, err = os.OpenFile(spec.Log, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
		if err != nil {
			return nil, err
		}
	}
	f, err := native.StartWithSize(cmd, &native.Winsize{Cols: 80, Rows: 24})
	if err != nil {
		if logFile != nil {
			logFile.Close()
		}
		return nil, err
	}
	s := &session{
		info:      Info{PID: cmd.Process.Pid, Spec: spec, Created: time.Now().UnixNano()},
		file:      f,
		pid:       cmd.Process.Pid,
		history:   make([]byte, capacity(spec.Scrollback)),
		change:    make(chan struct{}),
		done:      make(chan struct{}),
		consumers: map[*flowConsumer]struct{}{},
		flowCh:    make(chan struct{}, 1),
	}
	s.startWriteDrainer()
	go s.pump(cmd.Process, logFile, notify)
	if spec.Command != "" {
		if err = s.enqueueWrite([]byte(spec.Command + "\n")); err != nil {
			s.stop()
			return nil, err
		}
	}
	return s, nil
}
func (s *session) pump(process *os.Process, logFile *os.File, notify func(Event)) {
	f := s.file
	var parser controlParser
	buf := make([]byte, 65536)
	for {
		// Pause reading from the PTY master FD while visible consumers are backpressured.
		for {
			s.Lock()
			paused := s.shouldPauseLocked(time.Now())
			flowCh := s.flowCh
			s.Unlock()
			if !paused {
				break
			}
			select {
			case <-flowCh:
			case <-time.After(50 * time.Millisecond):
			}
		}

		s.reader.Lock()
		ready, pollErr := unix.Poll([]unix.PollFd{{Fd: int32(f.Fd()), Events: unix.POLLIN}}, 250)
		if ready == 0 || pollErr == unix.EINTR {
			s.reader.Unlock()
			continue
		}
		n, err := f.Read(buf)
		if n > 0 {
			if logFile != nil {
				_, _ = logFile.Write(buf[:n])
			}
			s.Lock()
			if notify != nil {
				parser.feed(buf[:n], func(title string) {
					s.info.ProcessTitle = title
					notify(Event{ID: s.info.ID, Kind: "pty.title", Title: title})
				}, func() {
					notify(Event{ID: s.info.ID, WorkspaceID: s.info.WorkspaceID, Kind: "pty.bell"})
				}, func(dir string) {
					s.info.Cwd = dir
				})
			}
			s.append(buf[:n])
			s.signal()
			s.Unlock()
		}
		s.reader.Unlock()
		if err != nil {
			break
		}
	}
	if logFile != nil {
		logFile.Close()
	}
	s.stopWriteDrainer()
	s.reader.Lock()
	defer s.reader.Unlock()
	status, _ := process.Wait()
	s.Lock()
	s.info.Exited = true
	s.info.Code = -1
	if status != nil {
		s.info.Code = status.ExitCode()
	}
	if notify != nil {
		notify(Event{ID: s.info.ID, Kind: "pty.exited", Code: s.info.Code})
	}
	s.signal()
	close(s.done)
	s.Unlock()
	f.Close()
}
func (s *session) stop() {
	s.stopWriteDrainer()
	s.Lock()
	if s.info.Exited {
		s.Unlock()
		return
	}
	s.stopping = true
	fg, _ := unix.IoctlGetInt(int(s.file.Fd()), unix.TIOCGPGRP)
	pid := s.pid
	s.Unlock()
	s.signalFlow()
	groups := map[int]bool{pid: true}
	if fg > 0 {
		groups[fg] = true
	}
	procs, err := unix.SysctlKinfoProcSlice("kern.proc.uid", os.Getuid())
	if err == nil {
		for _, p := range procs {
			group := int(p.Eproc.Pgid)
			if group <= 0 || groups[group] {
				continue
			}
			sid, e := unix.Getsid(int(p.Proc.P_pid))
			if e == nil && sid == pid {
				groups[group] = true
			}
		}
	}
	for g := range groups {
		syscall.Kill(-g, syscall.SIGHUP)
	}
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	select {
	case <-s.done:
	case <-timer.C:
	}
	for g := range groups {
		syscall.Kill(-g, syscall.SIGKILL)
	}
}
func (s *session) action(op, data string, cols, rows uint16) error {
	s.Lock()
	exited := s.info.Exited
	if op == "input" {
		s.inputGeneration++
	}
	s.Unlock()
	if exited {
		return errors.New("Terminal exited")
	}
	switch op {
	case "input":
		return s.enqueueWrite([]byte(data))
	case "resize":
		if cols == 0 || rows == 0 {
			return errors.New("Invalid terminal size")
		}
		return native.Setsize(s.file, &native.Winsize{Cols: cols, Rows: rows})
	}
	return fmt.Errorf("Unknown terminal action %q", op)
}
