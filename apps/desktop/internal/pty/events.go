package pty

import (
	"encoding/json"
	"golang.org/x/sys/unix"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Event struct {
	WorkspaceID string `json:"workspaceId,omitempty"`
	Seq         int64  `json:"seq"`
	ID          string `json:"id"`
	Kind        string `json:"kind"`
	Title       string `json:"title,omitempty"`
	Code        int    `json:"code"`
}
type journal struct {
	sync.Mutex
	recent  []Event
	changed chan struct{}
}

func (j *journal) add(e Event) {
	j.Lock()
	defer j.Unlock()
	e.Seq = time.Now().UnixNano()
	if n := len(j.recent); n > 0 {
		e.Seq = max(e.Seq, j.recent[n-1].Seq+1)
	}
	j.recent = append(j.recent, e)
	if len(j.recent) > 512 {
		j.recent = j.recent[1:]
	}
	if j.changed != nil {
		close(j.changed)
	}
	j.changed = make(chan struct{})
}
func (j *journal) watch(w http.ResponseWriter, r *http.Request) {
	since, _ := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	w.Header().Set("Content-Type", "application/x-ndjson")
	flush := http.NewResponseController(w)
	flush.Flush()
	for {
		j.Lock()
		if j.changed == nil {
			j.changed = make(chan struct{})
		}
		changed := j.changed
		var batch []Event
		for _, e := range j.recent {
			if e.Seq > since {
				batch = append(batch, e)
			}
		}
		j.Unlock()
		for _, e := range batch {
			if json.NewEncoder(w).Encode(e) != nil {
				return
			}
			since = e.Seq
		}
		if len(batch) > 0 && flush.Flush() != nil {
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-changed:
		}
	}
}

type controlParser struct {
	escape, osc bool
	payload     []byte
	lastBell    time.Time
}

func (p *controlParser) feed(b []byte, title func(string), bell func()) {
	for _, c := range b {
		if p.osc {
			if c == 7 || p.escape && c == '\\' {
				kind, text, ok := strings.Cut(string(p.payload), ";")
				if ok && (kind == "0" || kind == "2") && text != "" {
					title(text)
				}
				p.osc = false
				p.escape = false
				p.payload = p.payload[:0]
				continue
			}
			if c == 27 {
				p.escape = true
				continue
			}
			p.escape = false
			if len(p.payload) < 1024 {
				p.payload = append(p.payload, c)
			}
			continue
		}
		if p.escape && c == ']' {
			p.osc = true
		}
		p.escape = c == 27
		if c == 7 && time.Since(p.lastBell) > 250*time.Millisecond {
			bell()
			p.lastBell = time.Now()
		}
	}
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
