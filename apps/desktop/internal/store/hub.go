package store

import (
	"sync"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type subscriber struct {
	thread string
	ch     chan model.Event
}

type Hub struct {
	mu     sync.Mutex
	closed bool
	subs   map[*subscriber]struct{}
}

func NewHub() *Hub {
	return &Hub{
		subs: make(map[*subscriber]struct{}),
	}
}

func (h *Hub) Subscribe(buffer int) (<-chan model.Event, func()) {
	return h.SubscribeThread("", buffer)
}

func (h *Hub) SubscribeThread(thread string, buffer int) (<-chan model.Event, func()) {
	if buffer <= 0 {
		buffer = 64
	}
	sub := &subscriber{thread: thread, ch: make(chan model.Event, buffer)}
	h.mu.Lock()
	if h.closed {
		close(sub.ch)
		h.mu.Unlock()
		return sub.ch, func() {}
	}
	h.subs[sub] = struct{}{}
	h.mu.Unlock()

	return sub.ch, func() {
		h.mu.Lock()
		if _, ok := h.subs[sub]; ok {
			delete(h.subs, sub)
			close(sub.ch)
		}
		h.mu.Unlock()
	}
}

func (h *Hub) Publish(events ...model.Event) {
	if len(events) == 0 {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return
	}
	for _, ev := range events {
		for sub := range h.subs {
			if sub.thread != "" && ev.ThreadID != sub.thread {
				continue
			}
			select {
			case sub.ch <- ev:
			default:
				delete(h.subs, sub)
				close(sub.ch)
			}
		}
	}
}

func (h *Hub) Closed() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.closed
}

func (h *Hub) Close() {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return
	}
	h.closed = true
	for sub := range h.subs {
		delete(h.subs, sub)
		close(sub.ch)
	}
	h.mu.Unlock()
}
