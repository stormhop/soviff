package pty

import (
	"errors"
	"sync"
	"syscall"
	"time"
)

const (
	HighWatermark int64 = 256 << 10
	LowWatermark  int64 = 64 << 10
)

type flowConsumer struct {
	visible    bool
	sentOffset int64
	ackOffset  int64
	lastAckAt  time.Time
}

func (s *session) initFlow() {
	if s.flowCh == nil {
		s.flowCh = make(chan struct{}, 1)
	}
	if s.consumers == nil {
		s.consumers = map[*flowConsumer]struct{}{}
	}
}

func (s *session) startWriteDrainer() {
	s.writeMu.Lock()
	s.writeClosed = false
	s.writeBuf = nil
	s.writeCond = sync.NewCond(&s.writeMu)
	done := make(chan struct{})
	s.writeDone = done
	f := s.file
	s.writeMu.Unlock()

	go func() {
		defer close(done)
		for {
			s.writeMu.Lock()
			for len(s.writeBuf) == 0 && !s.writeClosed {
				s.writeCond.Wait()
			}
			if s.writeClosed && len(s.writeBuf) == 0 {
				s.writeMu.Unlock()
				return
			}
			chunk := s.writeBuf
			s.writeBuf = nil
			s.writeMu.Unlock()

			for len(chunk) > 0 {
				n, err := f.Write(chunk)
				if n > 0 {
					chunk = chunk[n:]
				}
				if err != nil {
					if errors.Is(err, syscall.EINTR) {
						continue
					}
					s.writeMu.Lock()
					s.writeClosed = true
					s.writeBuf = nil
					s.writeMu.Unlock()
					return
				}
				if n == 0 {
					return
				}
			}
		}
	}()
}

func (s *session) stopWriteDrainer() {
	s.writeMu.Lock()
	if s.writeCond == nil {
		s.writeMu.Unlock()
		return
	}
	s.writeClosed = true
	s.writeBuf = nil
	s.writeCond.Broadcast()
	s.writeMu.Unlock()
}

func (s *session) enqueueWrite(data []byte) error {
	if len(data) == 0 {
		return nil
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.writeCond == nil || s.writeClosed {
		return errors.New("Terminal input is closed")
	}
	if len(s.writeBuf)+len(data) > MaxWritePending {
		return ErrWriteBufferFull
	}
	s.writeBuf = append(s.writeBuf, data...)
	s.writeCond.Signal()
	return nil
}

func (s *session) registerConsumer(c *flowConsumer) {
	s.Lock()
	s.initFlow()
	s.consumers[c] = struct{}{}
	s.Unlock()
	s.signalFlow()
}

func (s *session) unregisterConsumer(c *flowConsumer) {
	s.Lock()
	delete(s.consumers, c)
	s.Unlock()
	s.signalFlow()
}

func (s *session) signalFlow() {
	s.Lock()
	ch := s.flowCh
	s.Unlock()
	if ch == nil {
		return
	}
	select {
	case ch <- struct{}{}:
	default:
	}
}

func (s *session) shouldPauseLocked(now time.Time) bool {
	if s.info.Exited || s.stopping || len(s.consumers) == 0 {
		s.paused = false
		return false
	}
	anyVisible := false
	exceededHigh := false
	aboveLow := false
	for c := range s.consumers {
		if !c.visible {
			continue
		}
		anyVisible = true
		if !c.lastAckAt.IsZero() && now.Sub(c.lastAckAt) >= AckStallTimeout {
			continue
		}
		inflight := c.sentOffset - c.ackOffset
		if inflight >= HighWatermark {
			exceededHigh = true
		}
		if inflight > LowWatermark {
			aboveLow = true
		}
	}
	if !anyVisible {
		s.paused = false
		return false
	}
	if s.paused {
		if !aboveLow {
			s.paused = false
		}
	} else if exceededHigh {
		s.paused = true
	}
	return s.paused
}

func (s *session) signal() { close(s.change); s.change = make(chan struct{}) }
func (s *session) append(p []byte) {
	s.info.Offset += int64(len(p))
	size := len(s.history)
	if len(p) >= size {
		copy(s.history, p[len(p)-size:])
		s.start = 0
		s.used = size
		return
	}
	at := (s.start + s.used) % size
	n := copy(s.history[at:], p)
	copy(s.history, p[n:])
	s.start = (s.start + max(0, s.used+len(p)-size)) % size
	s.used = min(size, s.used+len(p))
}
func (s *session) read(off int64, limit int) ([]byte, int64) {
	off = max(off, s.info.Offset-int64(s.used))
	off = min(off, s.info.Offset)
	n := min(int(s.info.Offset-off), limit)
	b := make([]byte, n)
	if n == 0 {
		return b, off
	}
	at := (s.start + s.used - int(s.info.Offset-off)) % len(s.history)
	k := copy(b, s.history[at:])
	copy(b[k:], s.history)
	return b, off + int64(n)
}
func (s *session) earliestOffsetLocked() int64 {
	return s.info.Offset - int64(s.used)
}
func capacity(rows int) int {
	if rows <= 0 {
		rows = 10000
	}
	return min(rows, 100000) * 210
}
