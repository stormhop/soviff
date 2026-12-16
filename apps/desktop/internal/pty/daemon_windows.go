//go:build windows

package pty

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/localipc"
	"golang.org/x/sys/windows"
)

func (d *daemon) replace(w http.ResponseWriter, r *http.Request) {
	d.Lock()
	defer d.Unlock()
	for _, session := range d.sessions {
		session.Lock()
		active := !session.info.Exited
		session.Unlock()
		if active {
			http.Error(w, "Close running terminals before updating Soviff", http.StatusConflict)
			return
		}
	}
	d.draining = true
	w.Header().Set("Soviff-Handover", "1")
	_, _ = fmt.Fprint(w, "ok")
	go func() { time.Sleep(100 * time.Millisecond); d.shutdown() }()
}

func RunningLimit() int {
	return 128
}
func Serve(state string) error { return serveVersion(state, Version) }
func serveVersion(state, version string) error {
	dir := filepath.Join(state, "ptyd", "scrollback")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	lock, err := os.OpenFile(filepath.Join(state, "ptyd.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	var overlapped windows.Overlapped
	if err = windows.LockFileEx(windows.Handle(lock.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &overlapped); err != nil {
		lock.Close()
		return err
	}
	defer lock.Close()
	ln, err := localipc.Listen(localipc.Name(state, "ptyd"))
	if err != nil {
		return err
	}
	defer ln.Close()
	muxListener, err := localipc.Listen(localipc.Name(state, "ptyd-mux"))
	if err != nil {
		return err
	}
	defer muxListener.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	d := &daemon{ctx: ctx, state: state, version: version, lock: lock, sessions: map[string]*session{}, dir: dir, shutdown: cancel}
	d.restore()
	server := &http.Server{Handler: d}
	go func() {
		for {
			conn, e := muxListener.Accept()
			if e != nil {
				return
			}
			go d.serveMuxConn(conn, bufio.NewReaderSize(conn, 65536))
		}
	}()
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
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".ptyd-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if _, err = f.Write(b); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	from, err := windows.UTF16PtrFromString(tmp)
	if err != nil {
		return err
	}
	to, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	return windows.MoveFileEx(from, to, windows.MOVEFILE_REPLACE_EXISTING|windows.MOVEFILE_WRITE_THROUGH)
}
