//go:build !windows

package pty

import (
	"errors"
	"slices"
)

type terminalAccountMove struct {
	inputGeneration uint64
	PendingAccountSwitch
	source  string
	command string
	change  AccountSwitch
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

func (d *daemon) resumeAccount(s *session, pid int, account string, offset int64) error {
	return s.resumeWithAccount(pid, account, offset)
}
