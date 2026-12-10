package provider

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"
)

const DefaultIdleTimeout = 10 * time.Minute

type poolEntry struct {
	session    Session
	account    string
	providerID string
	workspace  string
	busy       bool
	timer      *time.Timer
}

type Pool struct {
	mu          sync.Mutex
	idleTimeout time.Duration
	entries     map[string]*poolEntry
	closed      bool
}

func NewPool(idleTimeout time.Duration) *Pool {
	if idleTimeout <= 0 {
		idleTimeout = DefaultIdleTimeout
	}
	return &Pool{
		idleTimeout: idleTimeout,
		entries:     map[string]*poolEntry{},
	}
}

func (p *Pool) Acquire(ctx context.Context, threadID string, adapter Adapter, cfg SessionConfig, sink Sink) (Session, error) {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return nil, errors.New("Provider pool is closed")
	}
	var stale Session
	if existing, ok := p.entries[threadID]; ok {
		if existing.busy {
			p.mu.Unlock()
			return nil, errors.New("Provider session is busy")
		}
		fits := existing.account == cfg.Account && existing.providerID == cfg.ProviderID && existing.workspace == cfg.Workspace
		if session, ok := existing.session.(interface{ reusable(SessionConfig) bool }); ok {
			fits = fits && session.reusable(cfg)
		}
		if fits {
			if existing.timer != nil {
				existing.timer.Stop()
				existing.timer = nil
			}
			existing.busy = true
			sess := existing.session
			p.mu.Unlock()
			return sess, nil
		}
		if existing.timer != nil {
			existing.timer.Stop()
			existing.timer = nil
		}
		stale = existing.session
		delete(p.entries, threadID)
	}
	p.mu.Unlock()

	if stale != nil {
		_ = stale.Close()
	}

	if cfg.SessionEnvironment != nil {
		cfg.Env = append(cfg.Env, cfg.SessionEnvironment()...)
	}
	sess, err := adapter.Open(ctx, cfg, sink)
	if err != nil {
		return nil, err
	}

	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		_ = sess.Close()
		return nil, errors.New("Provider pool is closed")
	}
	if _, exists := p.entries[threadID]; exists {
		p.mu.Unlock()
		_ = sess.Close()
		return nil, errors.New("Provider session is busy")
	}
	p.entries[threadID] = &poolEntry{
		session: sess,
		account: cfg.Account, providerID: cfg.ProviderID,
		workspace: cfg.Workspace,
		busy:      true,
	}
	p.mu.Unlock()
	return sess, nil
}

func (p *Pool) Release(threadID string, broken bool) {
	p.mu.Lock()
	entry, ok := p.entries[threadID]
	if !ok {
		p.mu.Unlock()
		return
	}
	if broken || p.closed {
		if entry.timer != nil {
			entry.timer.Stop()
			entry.timer = nil
		}
		delete(p.entries, threadID)
		sess := entry.session
		p.mu.Unlock()
		_ = sess.Close()
		return
	}
	entry.busy = false
	timeout := p.idleTimeout
	entry.timer = time.AfterFunc(timeout, func() {
		p.evictIdle(threadID, entry)
	})
	p.mu.Unlock()
}

func (p *Pool) evictIdle(threadID string, target *poolEntry) {
	p.mu.Lock()
	entry, ok := p.entries[threadID]
	if !ok || entry != target || entry.busy {
		p.mu.Unlock()
		return
	}
	if bg, ok := entry.session.(interface{ BackgroundBusy() bool }); ok && !p.closed {
		p.mu.Unlock()
		if bg.BackgroundBusy() {
			p.mu.Lock()
			if current, ok := p.entries[threadID]; ok && current == target && !current.busy {
				current.timer = time.AfterFunc(p.idleTimeout, func() { p.evictIdle(threadID, target) })
			}
			p.mu.Unlock()
			return
		}
		p.mu.Lock()
		if current, ok := p.entries[threadID]; !ok || current != target || current.busy {
			p.mu.Unlock()
			return
		}
	}
	delete(p.entries, threadID)
	sess := entry.session
	p.mu.Unlock()
	_ = sess.Close()
}

func (p *Pool) Get(threadID string) Session {
	p.mu.Lock()
	defer p.mu.Unlock()
	if entry, ok := p.entries[threadID]; ok {
		return entry.session
	}
	return nil
}

func (p *Pool) Detach(threadID string) Session {
	p.mu.Lock()
	defer p.mu.Unlock()
	entry := p.entries[threadID]
	if entry == nil {
		return nil
	}
	if entry.timer != nil {
		entry.timer.Stop()
	}
	delete(p.entries, threadID)
	return entry.session
}

func (p *Pool) Evict(threadID string) {
	if sess := p.Detach(threadID); sess != nil {
		_ = sess.Close()
	}
}

func (p *Pool) Close() {
	p.mu.Lock()
	p.closed = true
	sessions := make([]Session, 0, len(p.entries))
	for id, entry := range p.entries {
		if entry.timer != nil {
			entry.timer.Stop()
			entry.timer = nil
		}
		sessions = append(sessions, entry.session)
		delete(p.entries, id)
	}
	p.mu.Unlock()
	for _, sess := range sessions {
		_ = sess.Close()
	}
}

func (p *Pool) ReadLimits(ctx context.Context, account string) (json.RawMessage, bool, error) {
	p.mu.Lock()
	var live *codexAppSession
	for _, e := range p.entries {
		if s, ok := e.session.(*codexAppSession); ok && s.cfg.Kind == "codex" && s.cfg.Account == account {
			live = s
			break
		}
	}
	p.mu.Unlock()
	if live == nil {
		return nil, false, nil
	}
	raw, err := live.call(ctx, "account/rateLimits/read", map[string]any{})
	return raw, true, err
}
func (p *Pool) ReleaseOffAccount(providerID, keepAccount string) []string {
	p.mu.Lock()
	var toClose []Session
	var busyThreads []string
	for id, e := range p.entries {
		if e.providerID != providerID || e.account == keepAccount {
			continue
		}
		if e.busy {
			busyThreads = append(busyThreads, id)
			continue
		}
		if e.timer != nil {
			e.timer.Stop()
			e.timer = nil
		}
		toClose = append(toClose, e.session)
		delete(p.entries, id)
	}
	p.mu.Unlock()
	for _, sess := range toClose {
		_ = sess.Close()
	}
	return busyThreads
}

func (p *Pool) Processes() map[int]string {
	p.mu.Lock()
	defer p.mu.Unlock()
	result := map[int]string{}
	for id, e := range p.entries {
		switch s := e.session.(type) {
		case *codexAppSession:
			if s.cmd != nil && s.cmd.Process != nil {
				result[s.cmd.Process.Pid] = id
			}
		case *claudeSession:
			if pid := s.pid.Load(); pid > 0 {
				result[int(pid)] = id
			}
		case *acpSession:
			if s.cmd != nil && s.cmd.Process != nil {
				result[s.cmd.Process.Pid] = id
			}
		}
	}
	return result
}
