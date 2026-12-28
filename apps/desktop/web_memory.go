package main

import (
	"sync"
	"time"
)

const webMemoryRest = time.Minute

type webMemory struct {
	mu   sync.Mutex
	left time.Time
}

func (m *webMemory) blur(now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.left.IsZero() {
		m.left = now
	}
}

func (m *webMemory) focus(now time.Time) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	rested := !m.left.IsZero() && now.Sub(m.left) >= webMemoryRest
	m.left = time.Time{}
	return rested
}
