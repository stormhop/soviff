//go:build !darwin && !windows

package pty

import "errors"

func (s *session) noteAccountSwitch(AccountSwitch) *PendingAccountSwitch {
	return nil
}

func (s *session) resumeWithAccount(int, string, int64) error {
	return errors.New("Terminal account switching is not supported on this platform")
}
