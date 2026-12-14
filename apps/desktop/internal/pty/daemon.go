//go:build !windows

package pty

import (
	"bytes"
	"context"
	"encoding/binary"

	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/sys/unix"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type daemon struct {
	ctx     context.Context
	state   string
	lock    *os.File
	version string
	events  journal
	sync.Mutex
	sessions map[string]*session
	dir      string
	shutdown context.CancelFunc
}

var validID = regexp.MustCompile("^[A-Za-z0-9_-]{1,128}$")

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
func (d *daemon) save() {
	d.Lock()
	defer d.Unlock()
	for id, s := range d.sessions {
		if err := d.snapshot(id, s); err != nil {
			fmt.Fprintln(os.Stderr, err)
		}
	}
}
func (d *daemon) snapshot(id string, s *session) error {
	s.Lock()
	if title := s.foreground(); title != "" && s.info.ProcessTitle != title {
		s.info.ProcessTitle = title
		d.events.add(Event{ID: id, Kind: "pty.title", Title: title})
	}
	info := s.info
	if s.saved && info.Offset == s.savedOffset && info.ProcessTitle == s.savedTitle && info.Exited == s.savedExit {
		s.Unlock()
		return nil
	}
	b, _ := s.read(0, s.used)
	s.Unlock()
	meta, err := json.Marshal(info)
	if err != nil {
		return err
	}
	var snap bytes.Buffer
	snap.Grow(4 + len(meta) + len(b))
	var length [4]byte
	binary.BigEndian.PutUint32(length[:], uint32(len(meta)))
	snap.Write(length[:])
	snap.Write(meta)
	snap.Write(b)
	if err = atomicFile(filepath.Join(d.dir, id+".bin"), snap.Bytes()); err != nil {
		return err
	}
	s.saved = true
	s.savedOffset = info.Offset
	s.savedTitle = info.ProcessTitle
	s.savedExit = info.Exited
	return nil
}
func (d *daemon) restore() {
	files, _ := filepath.Glob(filepath.Join(d.dir, "*.bin"))
	for _, file := range files {
		b, err := os.ReadFile(file)
		if err != nil || len(b) < 4 {
			continue
		}
		n := int(binary.BigEndian.Uint32(b[:4]))
		if n > len(b)-4 {
			continue
		}
		var info Info
		if json.Unmarshal(b[4:4+n], &info) != nil || !validID.MatchString(info.ID) || filepath.Base(file) != info.ID+".bin" {
			continue
		}
		info.AccountSwitch = nil
		if !info.Exited {
			info.Code = -1
		}
		info.Exited = true
		s := &session{info: info, history: make([]byte, capacity(info.Scrollback)), change: make(chan struct{})}
		s.append(b[4+n:])
		s.info.Offset = max(info.Offset, int64(s.used))
		s.snap = d.loadScreenSnapshot(info.ID)
		d.sessions[info.ID] = s
	}
}
func (d *daemon) remove(id string) {
	delete(d.sessions, id)
	os.Remove(filepath.Join(d.dir, id+".bin"))
	os.Remove(filepath.Join(d.dir, id+".snap"))
}
func (d *daemon) run(op string, r Request) (any, error) {
	d.Lock()
	s := d.sessions[r.ID]
	if op == "input" || op == "resize" {
		d.Unlock()
		if s == nil {
			return nil, errors.New("Unknown terminal")
		}
		return true, s.action(op, r.Data, r.Cols, r.Rows)
	}
	defer d.Unlock()
	switch op {
	case "switch-agent-account":
		if r.AccountChange == nil {
			return nil, errors.New("Missing account change")
		}
		return true, d.moveAccounts(*r.AccountChange)
	case "resume-with-account":
		if s == nil {
			return nil, errors.New("Unknown terminal")
		}
		offset := int64(-1)
		if r.ObservedOffset != nil {
			offset = *r.ObservedOffset
		}
		return true, s.resumeWithAccount(r.ExpectedPID, r.AccountID, offset)
	case "process":
		return os.Getpid(), nil
	case "list":
		out := []Info{}
		for _, s := range d.sessions {
			s.Lock()
			if r.WorkspaceID == "" || s.info.WorkspaceID == r.WorkspaceID {
				info := s.info
				info.ForegroundProcess, info.HasForegroundChild = s.inspectForeground()
				out = append(out, info)
			}
			s.Unlock()
		}
		sort.Slice(out, func(i, j int) bool { return out[i].Created < out[j].Created })
		return out, nil
	case "kill-all", "shutdown":
		for id, s := range d.sessions {
			s.stop()
			d.remove(id)
		}

		return true, nil
	case "open", "restart":
		if !validID.MatchString(r.ID) {
			return nil, errors.New("Invalid terminal ID")
		}
		if s != nil {
			s.Lock()
			info := s.info
			s.Unlock()
			if op == "open" || !info.Exited {
				if op == "open" && info.WorkspaceID != r.WorkspaceID {
					return nil, errors.New("Terminal belongs to another workspace")
				}
				return info, nil
			}
			r.Spec = info.Spec
		}
		if op == "restart" && s == nil {
			return nil, errors.New("Unknown terminal")
		}
		limit := r.Limit
		if limit <= 0 {
			limit = RunningLimit()
		}
		count := 0
		for _, s := range d.sessions {
			s.Lock()
			if !s.info.Exited {
				count++
			}
			s.Unlock()
		}
		if count >= limit {
			return nil, errors.New("Running terminal limit reached")
		}
		s, err := start(r.Spec, d.events.add, d.state)
		if err != nil {
			return nil, err
		}
		if err = d.snapshot(r.ID, s); err != nil {
			s.stop()
			return nil, err
		}
		d.sessions[r.ID] = s
		s.Lock()
		defer s.Unlock()
		return s.info, nil
	}
	if s == nil {
		return nil, errors.New("Unknown terminal")
	}
	if op == "end-observed" && (s.pid != r.ExpectedPID || r.ExpectedPID <= 0) {
		return nil, errors.New("Terminal process has changed")
	}
	if op == "close" || op == "end-observed" {
		s.stop()
		d.remove(r.ID)
		return true, nil
	}
	return nil, errors.New("Unknown terminal operation")
}
func (d *daemon) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	op := strings.TrimPrefix(r.URL.Path, "/")
	if op == "mux" {
		d.serveMux(w, r)
		return
	}
	if op == "events" {
		d.events.watch(w, r)
		return
	}
	if op == "replace" {
		d.replace(w, r)
		return
	}
	if op == "version" {
		w.Header().Set("Soviff-Handover", "1")
		fmt.Fprint(w, d.version)
		return
	}
	if op == "wait" {
		var req Request
		json.NewDecoder(r.Body).Decode(&req)
		d.Lock()
		s := d.sessions[req.ID]
		d.Unlock()
		if s == nil {
			http.NotFound(w, r)
			return
		}
		s.Lock()
		done := s.done
		exited := s.info.Exited
		s.Unlock()
		if !exited {
			select {
			case <-r.Context().Done():
				return
			case <-done:
			}
		}
		s.Lock()
		json.NewEncoder(w).Encode(s.info.Code)
		s.Unlock()
		return
	}
	if op == "stream" {
		id := r.URL.Query().Get("id")
		d.Lock()
		s := d.sessions[id]
		d.Unlock()
		if s == nil {
			http.NotFound(w, r)
			return
		}
		off, _ := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
		stream(w, r, s, off)
		return
	}
	var req Request
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	result, err := d.run(op, req)
	if err != nil {
		w.WriteHeader(400)
		result = map[string]string{"error": err.Error()}
	}
	json.NewEncoder(w).Encode(result)
	if op == "shutdown" && err == nil {
		http.NewResponseController(w).Flush()
		d.shutdown()
	}
}
func stream(w http.ResponseWriter, r *http.Request, s *session, off int64) {
	w.Header().Set("Content-Type", "application/octet-stream")
	w.WriteHeader(200)
	flush := http.NewResponseController(w)
	flush.Flush()
	var lastEmit time.Time
	for {
		s.Lock()
		b, end := s.read(off, 65536)
		changed := s.change
		exited, code := s.info.Exited, s.info.Code
		s.Unlock()
		if len(b) > 0 {
			if err := writeFrame(w, end, b); err != nil {
				return
			}
			off = end
			if flush.Flush() != nil {
				return
			}
			lastEmit = time.Now()
			continue
		}
		if exited {
			writeFrame(w, int64(code), nil)
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-changed:
			if !lastEmit.IsZero() && time.Since(lastEmit) < 4*time.Millisecond {
				timer := time.NewTimer(2 * time.Millisecond)
				select {
				case <-r.Context().Done():
					timer.Stop()
					return
				case <-timer.C:
				}
			}
		}
	}
}
