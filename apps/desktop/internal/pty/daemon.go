//go:build !windows

package pty

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

func RunningLimit() int {
	var l unix.Rlimit
	if unix.Getrlimit(unix.RLIMIT_NPROC, &l) != nil {
		return 128
	}
	return max(1, int(min(l.Cur/2, 4096)))
}
func Serve(state string) error { return serveVersion(state, Version) }
func serveVersion(state, version string) error {
	dir := filepath.Join(state, "ptyd", "scrollback")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	inherited, err := inherit()
	if err != nil {
		return err
	}
	var lock *os.File
	if inherited.LockFD > 0 {
		unix.CloseOnExec(inherited.LockFD)
		lock = os.NewFile(uintptr(inherited.LockFD), "ptyd.lock")
	} else {
		lock, err = os.OpenFile(filepath.Join(state, "ptyd.lock"), os.O_CREATE|os.O_RDWR, 0600)
		if err != nil {
			return err
		}
	}
	defer lock.Close()
	if err = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return err
	}
	socket, release, err := socketPath(state)
	if err != nil {
		return err
	}
	defer release()
	os.Remove(socket)
	ln, err := net.Listen("unix", socket)
	if err != nil {
		return err
	}
	defer ln.Close()
	if err = os.Chmod(socket, 0600); err != nil {
		return err
	}
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer cancel()
	d := &daemon{ctx: ctx, state: state, version: version, lock: lock, sessions: map[string]*session{}, dir: dir, shutdown: cancel}
	d.restore()
	if err = d.reattach(inherited.Live); err != nil {
		return err
	}
	server := &http.Server{Handler: d}
	done := make(chan struct{})
	go func() {
		defer close(done)
		tick := time.NewTicker(5 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-tick.C:
				if _, err := os.Stat(state); os.IsNotExist(err) {
					cancel()
					continue
				}
				d.save()
			case <-ctx.Done():
				server.Close()
				return
			}
		}
	}()
	err = server.Serve(ln)
	cancel()
	<-done
	d.Lock()
	for _, s := range d.sessions {
		s.stop()
	}
	d.Unlock()
	d.save()
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}
func atomicFile(path string, b []byte) error {
	if err := os.WriteFile(path+".tmp", b, 0600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}
