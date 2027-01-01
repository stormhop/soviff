package remote

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

const connectAttempts = 3

type run struct {
	server  *Server
	cancel  context.CancelFunc
	done    chan struct{}
	managed bool
}

type Manager struct {
	agents         Agents
	reader         fs.FS
	mu             sync.Mutex
	db             *store.Store
	current        *run
	state          string
	failure        string
	enabled        bool
	failures       int
	retry          *time.Timer
	retryBase      time.Duration
	lostLimit      time.Duration
	base           *registry
	client         string
	loaded         atomic.Bool
	loading        sync.Mutex
	mailbox        *mailbox
	closed         bool
	startupTimeout time.Duration
	probeInterval  time.Duration
	retryInterval  time.Duration
	connect        func(context.Context, string, string, chan<- string) error
	source         Source
	prepare        func(context.Context, func(int)) (string, error)
	progress       int
	probe          func(context.Context, string, string) bool
}

func NewManager(db *store.Store, manual *Server, transport http.RoundTripper, reader fs.FS, agents Agents, source Source) *Manager {
	client := &http.Client{Transport: transport, Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	m := &Manager{
		agents: agents, reader: reader, db: db, state: "off", connect: connectTunnel, source: source, prepare: source.install, progress: -1,
		startupTimeout: 2 * time.Minute, probeInterval: 15 * time.Second, retryInterval: 3 * time.Second,
		retryBase: 15 * time.Second, lostLimit: 3 * time.Minute,
		base: newRegistry(db), client: cmp.Or(os.Getenv("SOVIFF_REMOTE_CLIENT_ORIGIN"), defaultClient),
	}
	m.base.agents = agents
	m.base.pushClient = pushClient(transport)
	if vault, ok := agents.(Vault); ok {
		m.base.vault, m.base.vaultScope = vault, "devices"
	}
	m.probe = func(ctx context.Context, origin, proof string) bool {
		req, err := http.NewRequestWithContext(ctx, "GET", origin+"/v1/health", nil)
		if err != nil {
			return false
		}
		resp, err := client.Do(req)
		if err != nil {
			return false
		}
		defer resp.Body.Close()
		data, err := io.ReadAll(io.LimitReader(resp.Body, 128))
		return err == nil && resp.StatusCode == 200 && string(data) == proof
	}
	if manual != nil {
		if p := manual.pair.Load(); p != nil {
			p.mu.Lock()
			p.agents = agents
			p.pushClient = pushClient(transport)
			if os.Getenv("SOVIFF_REMOTE_PORT") != "" {
				if vault, ok := agents.(Vault); ok {
					p.vault, p.vaultScope = vault, p.origin+" "+p.client
					p.restore()
				}
			}
			p.mu.Unlock()
			p.watchAlerts(nil)
		}
		m.launch(manual, false)
		return m
	}
	m.base.watchAlerts(m.sharing)
	if saved, known := source.readState(); known {
		go m.load()
		if saved.Enabled {
			go m.start()
		}
	}
	return m
}

func (m *Manager) load() {
	m.loading.Lock()
	defer m.loading.Unlock()
	m.base.mu.Lock()
	if m.base.vault != nil && (!m.loaded.Load() || m.base.vaultLocked) {
		m.base.vaultLocked = false
		m.base.restore()
	}
	m.base.mu.Unlock()
	m.loaded.Store(true)
}

func (m *Manager) sharing() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.enabled && !m.closed
}

func (m *Manager) usesMailbox() bool { return m.client != "tunnel" }

func (m *Manager) pairable() bool {
	return m.current != nil && (m.state == "ready" || m.state != "stopping" && m.current.managed && m.usesMailbox())
}

func (m *Manager) mailTargets() (string, []string) {
	m.mu.Lock()
	r := m.current
	if r == nil || m.state != "ready" && m.state != "lost" {
		m.mu.Unlock()
		return "", nil
	}
	m.mu.Unlock()
	p := r.server.pair.Load()
	if p == nil {
		return "", nil
	}
	return p.origin, p.activeKeys()
}

func (m *Manager) launch(server *Server, managed bool) {
	ctx, cancel := context.WithCancel(context.Background())
	r := &run{server: server, cancel: cancel, done: make(chan struct{}), managed: managed}
	m.current = r
	m.state = "starting"
	m.failure = ""
	m.progress = -1
	if !managed && server.pair.Load() == nil {
		m.state = "local"
	}
	go m.monitor(ctx, r)
}

func (m *Manager) start() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed || m.current != nil {
		return
	}
	if m.retry != nil {
		m.retry.Stop()
		m.retry = nil
	}
	if !m.enabled {
		m.enabled = true
		m.failures = 0
		m.source.writeState(savedState{Enabled: true})
	}
	if m.db == nil {
		m.state = "failed"
		m.failure = "listener"
		return
	}
	s, err := listen(m.db, "", m.reader)
	if err != nil {
		m.state = "failed"
		m.failure = "listener"
		return
	}
	s.shared = true
	if m.usesMailbox() && m.mailbox == nil {
		m.mailbox = newMailbox(defaultRelays(), m.mailTargets)
		m.base.mu.Lock()
		m.base.changed = m.mailbox.notify
		m.base.mu.Unlock()
	}
	m.launch(s, true)
}

func (m *Manager) stop(permanent bool) {
	m.mu.Lock()
	m.closed = m.closed || permanent
	if m.retry != nil {
		m.retry.Stop()
		m.retry = nil
	}
	if !permanent {
		m.enabled = false
		m.source.writeState(savedState{})
	}
	r := m.current
	if r != nil {
		m.state = "stopping"
		r.cancel()
	} else {
		m.state = "off"
		m.failure = ""
	}
	m.mu.Unlock()
	if r != nil {
		<-r.done
	}
}

func (m *Manager) Close() {
	m.stop(true)
	m.mu.Lock()
	box := m.mailbox
	m.mailbox = nil
	m.mu.Unlock()
	box.close()
	m.base.close()
}

func (m *Manager) monitor(ctx context.Context, r *run) {
	origins := make(chan string)
	exited := make(chan error, 1)
	prepared := make(chan struct{})
	if r.managed {
		go func() {
			m.load()
			path, err := m.prepare(ctx, func(percent int) {
				m.mu.Lock()
				m.progress = percent
				m.mu.Unlock()
			})
			if err != nil {
				exited <- err
				return
			}
			close(prepared)
			for attempt := 1; ; attempt++ {
				err = m.connect(ctx, path, r.server.addr, origins)
				if attempt == connectAttempts || r.server.pair.Load() != nil || errors.Is(err, errMissing) || errors.Is(err, errLimited) {
					break
				}
				select {
				case <-time.After(time.Duration(attempt) * m.retryInterval):
					continue
				case <-ctx.Done():
				}
				break
			}
			exited <- err
		}()
	} else {
		exited = nil
	}
	failure := ""
	defer func() {
		m.mu.Lock()
		if m.state == "stopping" {
			failure = ""
		}
		m.state = "stopping"
		m.mu.Unlock()
		r.cancel()
		r.server.Close()
		if exited != nil {
			<-exited
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		m.state = "off"
		if failure != "" {
			m.state = "failed"
		}
		m.current = nil
		m.failure = failure
		if r.managed {
			m.scheduleRetry()
		}
		close(r.done)
	}()
	timeout := time.NewTimer(m.startupTimeout)
	defer timeout.Stop()
	if r.managed {
		timeout.Stop()
	}
	var lost time.Time
	tick := time.NewTimer(0)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-prepared:
			prepared = nil
			m.mu.Lock()
			m.progress = -1
			m.mu.Unlock()
			timeout.Reset(m.startupTimeout)
		case err := <-exited:
			exited = nil
			switch {
			case errors.Is(err, errMissing):
				failure = "missing"
			case errors.Is(err, errLimited):
				failure = "limited"
			case errors.Is(err, errSignature):
				failure = "signature"
			case errors.Is(err, errDownload):
				failure = "download"
			default:
				failure = "exit"
			}
			return
		case <-timeout.C:
			if r.managed {
				failure = "timeout"
				return
			}
		case origin := <-origins:
			prev := r.server.pair.Load()
			if prev != nil && prev.origin == origin {
				continue
			}
			next, err := m.base.at(origin, m.client)
			if err != nil {
				failure = "address"
				return
			}
			m.mu.Lock()
			if ctx.Err() != nil {
				m.mu.Unlock()
				return
			}
			r.server.pair.Store(next)
			m.state = "starting"
			m.mu.Unlock()
			if prev != nil {
				timeout.Reset(m.startupTimeout)
			}
			tick.Reset(0)
		case <-tick.C:
			p := r.server.pair.Load()
			if p == nil {
				continue
			}
			ok := m.probe(ctx, p.origin, r.server.proof)
			m.mu.Lock()
			if ctx.Err() != nil {
				m.mu.Unlock()
				return
			}
			if ok {
				timeout.Stop()
				lost = time.Time{}
				if m.state != "ready" {
					m.state = "ready"
					m.failures = 0
					m.mailbox.notify()
				}
				tick.Reset(m.probeInterval)
			} else {
				m.markLost(p)
				if m.state == "lost" && lost.IsZero() {
					lost = time.Now()
				}
				if r.managed && !lost.IsZero() && time.Since(lost) > m.lostLimit {
					failure = "timeout"
					m.mu.Unlock()
					return
				}
				tick.Reset(m.retryInterval)
			}
			m.mu.Unlock()
		}
	}
}

func (m *Manager) markLost(p *pairing) {
	if m.state == "ready" {
		m.state = "lost"
		p.mu.Lock()
		if p.client == p.origin && p.invite != nil && p.invite.ticket == "" {
			p.invite = nil
		}
		p.mu.Unlock()
	}
}

func (m *Manager) command(ctx context.Context, action, id string) (panel, error) {
	return m.commandAccess(ctx, action, id, FileAccess{})
}

func (m *Manager) commandAccess(ctx context.Context, action, id string, access FileAccess) (panel, error) {
	switch action {
	case "start":
		m.start()
		action = "status"
	case "stop":
		m.stop(false)
		action = "status"
	}
	if action != "status" {
		m.load()
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	state := func(result panel) panel {
		result.State, result.Failure = m.state, m.failure
		result.Retrying = m.retry != nil
		result.Download = m.current == nil && m.source.needsDownload()
		result.Managed = m.current == nil || m.current.managed
		result.Pairable = m.pairable()
		if result.Origin == "" && !m.usesMailbox() {
			result.Client = ""
		}
		if m.current != nil && m.progress >= 0 {
			progress := m.progress
			result.Progress = &progress
		}
		return result
	}
	r := m.current
	var p *pairing
	if r != nil {
		p = r.server.pair.Load()
	}
	if r != nil && !r.managed && p == nil || p == nil && !m.loaded.Load() || p == nil && (m.db == nil || m.closed) {
		if action != "status" {
			return panel{}, errDenied
		}
		return state(panel{Devices: []device{}, Projects: []project{}}), nil
	}
	if p == nil {
		client := m.client
		if !m.usesMailbox() {
			client = defaultClient
		}
		var err error
		if p, err = m.base.at("", client); err != nil {
			return panel{}, err
		}
	}
	if action == "issue" {
		if !m.pairable() {
			return panel{}, errDenied
		}
		if !r.managed || !m.usesMailbox() {
			m.mu.Unlock()
			ok := m.probe(ctx, p.origin, r.server.proof)
			m.mu.Lock()
			if m.current != r || m.state != "ready" || r.server.pair.Load() != p {
				return panel{}, errDenied
			}
			if !ok {
				if ctx.Err() == nil {
					m.markLost(p)
				}
				return panel{}, errDenied
			}
		}
	}
	result, err := p.manageAccess(action, id, access)
	return state(result), err
}

func (m *Manager) scheduleRetry() {
	if !m.enabled || m.closed || m.failure == "" || m.failure == "missing" || m.failure == "signature" {
		return
	}
	wait := min(5*time.Minute, m.retryBase<<min(m.failures, 6))
	if m.failure == "limited" {
		wait = max(wait, 20*time.Minute)
	}
	m.failures++
	m.retry = time.AfterFunc(wait, m.start)
}

func (m *Manager) Desktop(w http.ResponseWriter, r *http.Request) {
	var cmd struct {
		Action, ID string
		FileAccess
	}
	if r.Header.Get("X-Soviff-Desktop") != "1" || json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&cmd) != nil {
		w.WriteHeader(400)
		return
	}
	result, err := m.commandAccess(r.Context(), cmd.Action, cmd.ID, cmd.FileAccess)
	if err != nil {
		w.WriteHeader(409)
		json.NewEncoder(w).Encode(map[string]string{"error": "Remote request unavailable"})
		return
	}
	json.NewEncoder(w).Encode(result)
}
