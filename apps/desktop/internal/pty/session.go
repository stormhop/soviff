package pty

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	native "github.com/creack/pty"
	"golang.org/x/sys/unix"
)

type Spec struct {
	Args        []string `json:"args,omitempty"`
	Script      string   `json:"script,omitempty"`
	Env         []string `json:"env,omitempty"`
	Log         string   `json:"log,omitempty"`
	ID          string   `json:"id"`
	WorkspaceID string   `json:"workspaceId"`
	Cwd         string   `json:"cwd"`
	Shell       string   `json:"shell,omitempty"`
	Command     string   `json:"command,omitempty"`
	Title       string   `json:"title,omitempty"`
	Color       string   `json:"color,omitempty"`
	Limit       int      `json:"limit,omitempty"`
	Scrollback  int      `json:"scrollback,omitempty"`
}
type Info struct {
	AccountSwitch *PendingAccountSwitch `json:"accountSwitch,omitempty"`
	PID           int                   `json:"pid,omitempty"`
	ProcessTitle  string                `json:"processTitle,omitempty"`
	Created       int64                 `json:"created"`
	Spec
	Exited bool  `json:"exited"`
	Code   int   `json:"code"`
	Offset int64 `json:"offset"`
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
func capacity(rows int) int {
	if rows <= 0 {
		rows = 10000
	}
	return min(rows, 100000) * 210
}
func start(spec Spec, notify func(Event)) (*session, error) {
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
	cmd := exec.Command(shell, args...)
	if spec.Script != "" {
		cmd = exec.Command("/bin/bash", "-e", "-c", spec.Script)
	}
	cmd.Dir = spec.Cwd
	cmd.Env = append(cmd.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Hunklo", "HUNKLO_WORKSPACE_PATH="+spec.Cwd, "HUNKLO_TERMINAL_ID="+spec.ID)
	if os.Getenv("LANG") == "" {
		cmd.Env = append(cmd.Env, "LANG=en_US.UTF-8")
	}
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
	s := &session{info: Info{PID: cmd.Process.Pid, Spec: spec, Created: time.Now().UnixNano()}, file: f, pid: cmd.Process.Pid, history: make([]byte, capacity(spec.Scrollback)), change: make(chan struct{}), done: make(chan struct{})}
	go s.pump(cmd.Process, logFile, notify)
	if spec.Command != "" {
		if _, err = io.WriteString(f, spec.Command+"\n"); err != nil {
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
				}, func() { notify(Event{ID: s.info.ID, WorkspaceID: s.info.WorkspaceID, Kind: "pty.bell"}) })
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
	s.Lock()
	if s.info.Exited {
		s.Unlock()
		return
	}
	fg, _ := unix.IoctlGetInt(int(s.file.Fd()), unix.TIOCGPGRP)
	pid := s.pid
	s.Unlock()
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
		_, err := io.Copy(s.file, strings.NewReader(data))
		return err
	case "resize":
		if cols == 0 || rows == 0 {
			return errors.New("Invalid terminal size")
		}
		return native.Setsize(s.file, &native.Winsize{Cols: cols, Rows: rows})
	}
	return fmt.Errorf("Unknown terminal action %q", op)
}
