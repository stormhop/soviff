package pty

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/kballard/go-shellquote"
	"golang.org/x/sys/unix"
)

type AccountSwitch struct {
	Provider   string `json:"provider"`
	From       string `json:"from"`
	To         string `json:"to"`
	Policy     string `json:"policy"`
	Binary     string `json:"binary"`
	HomeKey    string `json:"homeKey"`
	SystemHome string `json:"systemHome"`
	OldHome    string `json:"oldHome"`
	NewHome    string `json:"newHome"`
}

type PendingAccountSwitch struct {
	PID       int    `json:"pid"`
	Provider  string `json:"provider"`
	Account   string `json:"account"`
	Resumable bool   `json:"resumable"`
}

type terminalAccountMove struct {
	inputGeneration uint64
	PendingAccountSwitch
	source  string
	command string
	change  AccountSwitch
}

var resumeID = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$")

func (s *session) foregroundAgent(change AccountSwitch) (int, []string, bool) {
	if s.info.Exited || s.info.Script != "" || s.file == nil || !filepath.IsAbs(change.Binary) {
		return 0, nil, false
	}
	pid, err := unix.IoctlGetInt(int(s.file.Fd()), unix.TIOCGPGRP)
	if err != nil || pid <= 0 || pid == s.pid {
		return 0, nil, false
	}
	raw, err := unix.SysctlRaw("kern.procargs2", pid)
	if err != nil || len(raw) < 5 {
		return 0, nil, false
	}
	count := int(binary.NativeEndian.Uint32(raw[:4]))
	exe, rest, ok := bytes.Cut(raw[4:], []byte{0})
	if !ok || count < 1 || count > 128 {
		return 0, nil, false
	}
	program, err := os.Stat(string(exe))
	if err != nil {
		return 0, nil, false
	}
	expected, err := os.Stat(change.Binary)
	if err != nil || !os.SameFile(program, expected) {
		return 0, nil, false
	}
	parts := bytes.Split(bytes.TrimLeft(rest, "\x00"), []byte{0})
	if len(parts) < count || (s.info.Shell != "" && !slices.Contains([]string{"zsh", "bash", "sh", "fish", "ksh", "dash"}, filepath.Base(s.info.Shell))) {
		return 0, nil, false
	}
	if !compatibleAgentEnvironment(change, parts[count:]) {
		return 0, nil, false
	}
	var args []string
	for _, arg := range parts[1:count] {
		args = append(args, string(arg))
	}
	if len(args) > 0 && !(len(args) == 2 && (args[0] == "--resume" || args[0] == "-r" || (change.Provider == "antigravity" && args[0] == "--conversation")) && resumeID.MatchString(args[1])) {
		return 0, nil, false
	}
	return pid, args, true
}

func (s *session) noteAccountSwitch(change AccountSwitch) *PendingAccountSwitch {
	s.Lock()
	defer s.Unlock()
	from := change.From
	if prior := s.accountMove; prior != nil {
		if pid, _, ok := s.foregroundAgent(prior.change); ok && pid == prior.PID {
			if prior.Provider != change.Provider {
				return nil
			}
			from = prior.source
			change.OldHome = prior.change.OldHome
		}
	}
	pid, args, ok := s.foregroundAgent(change)
	s.accountMove = nil
	s.info.AccountSwitch = nil
	if !ok {
		return nil
	}
	if from == change.To {
		return nil
	}
	cmd := []string{"/usr/bin/env"}
	if change.NewHome != "" {
		cmd = append(cmd, change.HomeKey+"="+change.NewHome)
	} else if change.HomeKey != "HOME" {
		cmd = append(cmd, "-u", change.HomeKey)
	}
	cmd = append(cmd, change.Binary)
	cmd = append(cmd, args...)
	s.accountMove = &terminalAccountMove{PendingAccountSwitch: PendingAccountSwitch{PID: pid, Provider: change.Provider, Account: change.To, Resumable: len(args) == 2}, inputGeneration: s.inputGeneration, source: from, change: change, command: shellquote.Join(cmd...)}
	if change.Policy == "keep" {
		return nil
	}
	pending := s.accountMove.PendingAccountSwitch
	s.info.AccountSwitch = &pending
	return &pending
}

func (s *session) resumeWithAccount(pid int, account string, expectedOffset int64) error {
	s.Lock()
	defer s.Unlock()
	move := s.accountMove
	if s.info.Exited || s.info.AccountSwitch == nil || move == nil || move.PID != pid || move.Account != account {
		return errors.New("The terminal account switch has changed")
	}
	if expectedOffset >= 0 && (expectedOffset != s.info.Offset || move.inputGeneration != s.inputGeneration) {
		return errors.New("The terminal is active")
	}
	fg, _, ok := s.foregroundAgent(move.change)
	if !ok || fg != pid {
		s.info.AccountSwitch = nil
		return errors.New("The terminal process has changed")
	}
	proc, err := unix.SysctlKinfoProc("kern.proc.pid", pid)
	if err != nil || int(proc.Eproc.Ppid) != s.pid {
		return errors.New("Only a foreground agent launched by the terminal shell can be restarted")
	}
	shell, err := unix.SysctlKinfoProc("kern.proc.pid", s.pid)
	if err != nil || !slices.Contains([]string{"zsh", "bash", "sh", "fish", "ksh", "dash"}, unix.ByteSliceToString(shell.Proc.P_comm[:])) {
		return errors.New("The terminal shell has changed")
	}
	if err := syscall.Kill(pid, syscall.SIGTERM); err != nil {
		return err
	}
	end := time.Now().Add(1500 * time.Millisecond)
	for time.Now().Before(end) {
		fg, err = unix.IoctlGetInt(int(s.file.Fd()), unix.TIOCGPGRP)
		if err != nil {
			return err
		}
		if fg == s.pid {
			s.info.AccountSwitch = nil
			s.accountMove = nil
			_, err = io.WriteString(s.file, move.command+"\n")
			return err
		}
		if fg != pid {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	return errors.New("The terminal did not return to its shell")
}

func (d *daemon) moveAccounts(change AccountSwitch) error {
	if !slices.Contains([]string{"antigravity", "claude"}, change.Provider) || !slices.Contains([]string{"ask", "keep", "restart"}, change.Policy) {
		return errors.New("Invalid terminal switch")
	}
	for _, s := range d.sessions {
		s.Lock()
		wasPending := s.info.AccountSwitch != nil && s.info.AccountSwitch.Provider == change.Provider
		s.Unlock()
		pending := s.noteAccountSwitch(change)
		if pending == nil && !wasPending {
			continue
		}
		if pending != nil && change.Policy == "restart" {
			_ = s.resumeWithAccount(pending.PID, change.To, -1)
		}
		d.events.add(Event{ID: s.info.ID, Kind: "pty.account-switch"})
	}
	return nil
}

func compatibleAgentEnvironment(change AccountSwitch, vars [][]byte) bool {
	for _, raw := range vars {
		key, value, found := strings.Cut(string(raw), "=")
		if !found || value == "" {
			continue
		}
		if key == change.HomeKey && value != change.SystemHome && value != change.OldHome {
			return false
		}
		if change.Provider == "antigravity" {
			switch key {
			case "GEMINI_HOME", "XDG_CONFIG_HOME", "DBUS_SESSION_BUS_ADDRESS", "AGY_CLI_FORCE_FILE_TOKEN_STORAGE":
				if value != os.Getenv(key) {
					return false
				}
			}
		} else if key == "HOME" && value != os.Getenv("HOME") {
			return false
		}
	}
	return true
}
