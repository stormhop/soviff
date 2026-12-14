//go:build !windows

package pty

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/unix"
)

type liveTerminal struct {
	ID      string
	PID, FD int
}
type handover struct {
	LockFD int
	Live   []liveTerminal
}

func duplicate(file *os.File) (int, error) { return unix.Dup(int(file.Fd())) }
func (d *daemon) replace(w http.ResponseWriter, r *http.Request) {
	var executable string
	if r.Method != "POST" || json.NewDecoder(r.Body).Decode(&executable) != nil || !filepath.IsAbs(executable) {
		http.Error(w, "Invalid replacement", 400)
		return
	}
	d.Lock()
	defer d.Unlock()
	fail := func(err error) { http.Error(w, err.Error(), 500) }
	info := handover{}
	var err error
	info.LockFD, err = duplicate(d.lock)
	if err != nil {
		fail(err)
		return
	}
	defer unix.Close(info.LockFD)
	for id, s := range d.sessions {
		s.reader.Lock()
		defer s.reader.Unlock()
		if err = d.snapshot(id, s); err != nil {
			fail(err)
			return
		}
		s.Lock()
		exited := s.info.Exited
		s.Unlock()
		if exited {
			continue
		}
		fd, err := duplicate(s.file)
		if err != nil {
			fail(err)
			return
		}
		defer unix.Close(fd)
		info.Live = append(info.Live, liveTerminal{ID: id, PID: s.pid, FD: fd})
	}
	b, err := json.Marshal(info)
	if err != nil {
		fail(err)
		return
	}
	err = syscall.Exec(executable, []string{executable, "--ptyd", d.state}, append(os.Environ(), "SOVIFF_PTY_HANDOVER="+string(b)))
	if err != nil {
		fail(err)
	}
}
func inherit() (handover, error) {
	var h handover
	value := os.Getenv("SOVIFF_PTY_HANDOVER")
	if value == "" {
		return h, nil
	}
	os.Unsetenv("SOVIFF_PTY_HANDOVER")
	err := json.Unmarshal([]byte(value), &h)
	return h, err
}
func (d *daemon) reattach(live []liveTerminal) error {
	for _, l := range live {
		s := d.sessions[l.ID]
		if s == nil {
			return errors.New("Missing terminal snapshot")
		}
		unix.CloseOnExec(l.FD)
		s.file = os.NewFile(uintptr(l.FD), "pty")
		s.pid = l.PID
		s.info.PID = l.PID
		s.info.Exited = false
		s.done = make(chan struct{})
		s.initFlow()
		s.startWriteDrainer()
		process, err := os.FindProcess(l.PID)
		if err != nil {
			return err
		}
		var output *os.File
		if s.info.Log != "" {
			output, err = os.OpenFile(s.info.Log, os.O_APPEND|os.O_WRONLY, 0600)
			if err != nil {
				return err
			}
		}
		go s.pump(process, output, d.events.add)
	}
	return nil
}
