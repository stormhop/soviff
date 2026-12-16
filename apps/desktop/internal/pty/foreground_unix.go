//go:build !windows

package pty

import "golang.org/x/sys/unix"

func (s *session) inspectForeground() (name string, hasChild bool) {
	if s.file == nil || s.info.Exited {
		return "", false
	}
	fg, err := unix.IoctlGetInt(int(s.file.Fd()), unix.TIOCGPGRP)
	if err != nil || fg <= 0 {
		return "", false
	}
	proc, err := unix.SysctlKinfoProc("kern.proc.pid", fg)
	if err != nil {
		return "", fg != s.pid
	}
	return unix.ByteSliceToString(proc.Proc.P_comm[:]), fg != s.pid
}

func (s *session) foreground() string {
	if s.file == nil || s.info.Exited {
		return ""
	}
	pid, err := unix.IoctlGetInt(int(s.file.Fd()), unix.TIOCGPGRP)
	if err != nil || pid <= 0 || pid == s.foregroundPID {
		return ""
	}
	s.foregroundPID = pid
	proc, err := unix.SysctlKinfoProc("kern.proc.pid", pid)
	if err != nil {
		return ""
	}
	return unix.ByteSliceToString(proc.Proc.P_comm[:])
}
