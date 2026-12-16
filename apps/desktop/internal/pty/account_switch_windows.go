package pty

import (
	"errors"
	"path/filepath"
	"strings"
)

func canSwitchAgent(info Info, change AccountSwitch) bool {
	if info.Exited || info.Script != "" || info.Command != "" || info.WorkspaceID == "onboarding" || !filepath.IsAbs(change.Binary) {
		return false
	}
	if !strings.EqualFold(filepath.Clean(info.Shell), filepath.Clean(change.Binary)) {
		return false
	}
	if len(info.Args) != 0 && !(change.Provider == "claude" && len(info.Args) == 3 && info.Args[0] == "--resume" && info.Args[2] == "--fork-session") {
		return false
	}
	if change.Provider == "claude" {
		current := change.SystemHome
		for _, entry := range info.Env {
			key, value, ok := strings.Cut(entry, "=")
			if ok && strings.EqualFold(key, change.HomeKey) {
				current = value
			}
		}
		expected := change.OldHome
		if expected == "" {
			expected = change.SystemHome
		}
		if !strings.EqualFold(current, expected) {
			return false
		}
	}
	return true
}

func (d *daemon) moveAccounts(change AccountSwitch) error {
	if change.Provider != "claude" && change.Provider != "antigravity" {
		return errors.New("Unknown terminal provider")
	}
	for id, s := range d.sessions {
		s.Lock()
		if s.info.AccountSwitch != nil && s.info.AccountSwitch.Provider != change.Provider {
			s.Unlock()
			continue
		}
		prior := s.info.AccountSwitch
		if prior != nil && s.move != nil {
			changeCopy := change
			changeCopy.OldHome = s.move.OldHome
			changeCopy.From = s.move.From
			s.setAccountChoice(changeCopy)
		} else {
			s.setAccountChoice(change)
		}
		changed := prior != nil || s.info.AccountSwitch != nil
		s.Unlock()
		if changed {
			d.events.add(Event{ID: id, Kind: "pty.account-switch"})
		}
	}
	return nil
}

func (s *session) setAccountChoice(change AccountSwitch) {
	s.info.AccountSwitch = nil
	s.move = nil
	if s.stopping || change.From == change.To || change.Policy == "keep" || !canSwitchAgent(s.info, change) {
		return
	}
	s.move = &change
	s.info.AccountSwitch = &PendingAccountSwitch{PID: s.pid, Provider: change.Provider, Account: change.To}
}

func (d *daemon) resumeAccount(s *session, pid int, account string, offset int64) error {
	s.Lock()
	if offset >= 0 || s.move == nil || s.info.AccountSwitch == nil || s.pid != pid || s.move.To != account || s.stopping || !canSwitchAgent(s.info, *s.move) {
		s.Unlock()
		return errors.New("The terminal account switch has changed")
	}
	change := *s.move
	spec := s.info.Spec
	spec.Env = nil
	for _, entry := range s.info.Env {
		key, _, _ := strings.Cut(entry, "=")
		if !strings.EqualFold(key, change.HomeKey) {
			spec.Env = append(spec.Env, entry)
		}
	}
	if change.NewHome != "" {
		spec.Env = append(spec.Env, change.HomeKey+"="+change.NewHome)
	}
	if change.Provider == "antigravity" {
		spec.Env = append(spec.Env, "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true")
	}
	spec.Args = nil
	previousOffset := s.info.Offset
	s.Unlock()
	next, err := start(spec, d.events.add, d.state)
	if err != nil {
		return err
	}
	s.Lock()
	if s.info.Exited || s.stopping || s.info.Offset != previousOffset {
		s.Unlock()
		next.stop()
		return errors.New("The terminal changed during account switching")
	}
	s.stopping = true
	s.Unlock()
	s.stop()
	d.remove(spec.ID)
	d.sessions[spec.ID] = next
	return nil
}
