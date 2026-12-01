//go:build !darwin || !cgo

package api

import (
	"sync"
	"time"
)

type pollingPlatformWatch struct {
	mu     sync.Mutex
	closed bool
	stopCh chan struct{}
	doneCh chan struct{}
}

func startPlatformWatch(_ []string, onEvents func([]string)) (platformWatch, error) {
	w := &pollingPlatformWatch{
		stopCh: make(chan struct{}),
		doneCh: make(chan struct{}),
	}
	go func() {
		defer close(w.doneCh)
		ticker := time.NewTicker(1200 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-w.stopCh:
				return
			case <-ticker.C:
				onEvents(nil)
			}
		}
	}()
	return w, nil
}

func (w *pollingPlatformWatch) Close() {
	w.mu.Lock()
	if w.closed {
		w.mu.Unlock()
		return
	}
	w.closed = true
	close(w.stopCh)
	w.mu.Unlock()
	<-w.doneCh
}
