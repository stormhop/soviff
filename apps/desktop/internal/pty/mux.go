//go:build !windows

package pty

import (
	"bufio"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

type muxSub struct {
	id       string
	sess     *session
	consumer *flowConsumer
	wake     chan struct{}
	ctx      context.Context
	cancel   context.CancelFunc
	done     chan struct{}
}

func (sub *muxSub) triggerWake() {
	select {
	case sub.wake <- struct{}{}:
	default:
	}
}

type muxConn struct {
	d       *daemon
	conn    net.Conn
	br      *bufio.Reader
	writeMu sync.Mutex
	subsMu  sync.Mutex
	subs    map[string]*muxSub
}

func (m *muxConn) sendFrame(typ uint8, id string, payload []byte) error {
	raw, err := EncodeMuxFrame(typ, id, payload)
	if err != nil {
		return err
	}
	m.writeMu.Lock()
	defer m.writeMu.Unlock()
	return WriteLengthPrefixed(m.conn, raw)
}

func (m *muxConn) sendError(id, msg string) {
	_ = m.sendFrame(FrameError, id, []byte(msg))
}

func (m *muxConn) sendReset(id string, offset int64, reason uint8) error {
	var p [9]byte
	binary.BigEndian.PutUint64(p[:8], uint64(offset))
	p[8] = reason
	return m.sendFrame(FrameReset, id, p[:])
}

func (m *muxConn) detach(id string) {
	m.subsMu.Lock()
	sub := m.subs[id]
	delete(m.subs, id)
	m.subsMu.Unlock()
	if sub != nil {
		sub.cancel()
		<-sub.done
	}
}

func (m *muxConn) closeAll() {
	m.subsMu.Lock()
	subs := make([]*muxSub, 0, len(m.subs))
	for id, sub := range m.subs {
		subs = append(subs, sub)
		delete(m.subs, id)
	}
	m.subsMu.Unlock()
	for _, sub := range subs {
		sub.cancel()
	}
	for _, sub := range subs {
		<-sub.done
	}
}

func (m *muxConn) runSub(sub *muxSub) {
	defer close(sub.done)
	sub.sess.registerConsumer(sub.consumer)
	defer sub.sess.unregisterConsumer(sub.consumer)

	var lastEmit time.Time
	exitedSent := false
	for {
		if sub.ctx.Err() != nil {
			return
		}
		sub.sess.Lock()
		visible := sub.consumer.visible
		off := sub.consumer.sentOffset
		earliest := sub.sess.earliestOffsetLocked()
		exited := sub.sess.info.Exited
		code := sub.sess.info.Code
		changed := sub.sess.change

		if !visible {
			sub.sess.Unlock()
			select {
			case <-sub.ctx.Done():
				return
			case <-sub.wake:
			}
			continue
		}

		if off < earliest {
			sub.consumer.sentOffset = earliest
			sub.consumer.ackOffset = earliest
			sub.consumer.lastAckAt = time.Now()
			sub.sess.Unlock()
			if err := m.sendReset(sub.id, earliest, ResetReasonGap); err != nil {
				return
			}
			continue
		}

		b, end := sub.sess.read(off, 65536)
		if len(b) > 0 {
			sub.consumer.sentOffset = end
			sub.sess.shouldPauseLocked(time.Now())
		}
		sub.sess.Unlock()

		if len(b) > 0 {
			payload := make([]byte, 8+len(b))
			binary.BigEndian.PutUint64(payload[:8], uint64(end))
			copy(payload[8:], b)
			if err := m.sendFrame(FrameOutput, sub.id, payload); err != nil {
				return
			}
			lastEmit = time.Now()
			continue
		}

		if exited {
			if !exitedSent {
				var p [4]byte
				binary.BigEndian.PutUint32(p[:], uint32(int32(code)))
				if err := m.sendFrame(FrameExited, sub.id, p[:]); err != nil {
					return
				}
				exitedSent = true
			}
			select {
			case <-sub.ctx.Done():
				return
			case <-sub.wake:
			}
			continue
		}

		select {
		case <-sub.ctx.Done():
			return
		case <-sub.wake:
		case <-changed:
			// Adaptive coalescing: emit immediately after idle (>=4ms), coalesce rapid bursts briefly (2ms).
			if !lastEmit.IsZero() && time.Since(lastEmit) < 4*time.Millisecond {
				timer := time.NewTimer(2 * time.Millisecond)
				select {
				case <-sub.ctx.Done():
					timer.Stop()
					return
				case <-timer.C:
				}
			}
		}
	}
}

func (m *muxConn) handleFrame(frame MuxFrame) error {
	switch frame.Type {
	case FramePing:
		return m.sendFrame(FramePong, frame.ID, frame.Payload)
	case FramePong:
		return nil
	case FrameDetach:
		m.detach(frame.ID)
		return nil
	}

	m.d.Lock()
	s := m.d.sessions[frame.ID]
	m.d.Unlock()
	if s == nil {
		m.sendError(frame.ID, "Unknown terminal")
		return nil
	}

	switch frame.Type {
	case FrameAttach:
		if len(frame.Payload) < 13 {
			m.sendError(frame.ID, "Invalid attach payload")
			return nil
		}
		since := int64(binary.BigEndian.Uint64(frame.Payload[0:8]))
		cols := binary.BigEndian.Uint16(frame.Payload[8:10])
		rows := binary.BigEndian.Uint16(frame.Payload[10:12])
		visible := frame.Payload[12] != 0

		if cols > 0 && rows > 0 {
			_ = s.action("resize", "", cols, rows)
		}

		m.detach(frame.ID)
		var sendSnap *screenSnapshot
		s.Lock()
		earliest := s.earliestOffsetLocked()
		if since == 0 && s.snap != nil && s.snap.Offset >= earliest && s.snap.Offset <= s.info.Offset && (s.info.Offset-s.snap.Offset) <= HiddenDeltaLimit*2 {
			cp := *s.snap
			sendSnap = &cp
			since = cp.Offset
		}
		needReset := sendSnap == nil && since > 0 && since < earliest
		if since < earliest {
			since = earliest
		}
		if since > s.info.Offset {
			since = s.info.Offset
		}
		s.Unlock()

		if sendSnap != nil {
			p := make([]byte, 13+len(sendSnap.Data))
			binary.BigEndian.PutUint64(p[0:8], uint64(sendSnap.Offset))
			binary.BigEndian.PutUint16(p[8:10], sendSnap.Cols)
			binary.BigEndian.PutUint16(p[10:12], sendSnap.Rows)
			p[12] = 0
			copy(p[13:], sendSnap.Data)
			if err := m.sendFrame(FrameSnapshot, frame.ID, p); err != nil {
				return err
			}
		} else if needReset {
			if err := m.sendReset(frame.ID, since, ResetReasonGap); err != nil {
				return err
			}
		}

		ctx, cancel := context.WithCancel(context.Background())
		sub := &muxSub{
			id:   frame.ID,
			sess: s,
			consumer: &flowConsumer{
				visible:    visible,
				sentOffset: since,
				ackOffset:  since,
				lastAckAt:  time.Now(),
			},
			wake:   make(chan struct{}, 1),
			ctx:    ctx,
			cancel: cancel,
			done:   make(chan struct{}),
		}
		m.subsMu.Lock()
		m.subs[frame.ID] = sub
		m.subsMu.Unlock()
		go m.runSub(sub)
		return nil

	case FrameInput:
		if len(frame.Payload) < 4 {
			m.sendError(frame.ID, "Invalid input payload")
			return nil
		}
		// Bytes 0..4 are the monotonic input sequence number from the client.
		data := frame.Payload[4:]
		if err := s.action("input", string(data), 0, 0); err != nil {
			m.sendError(frame.ID, err.Error())
		}
		return nil

	case FrameResize:
		if len(frame.Payload) < 4 {
			m.sendError(frame.ID, "Invalid resize payload")
			return nil
		}
		cols := binary.BigEndian.Uint16(frame.Payload[0:2])
		rows := binary.BigEndian.Uint16(frame.Payload[2:4])
		if err := s.action("resize", "", cols, rows); err != nil {
			m.sendError(frame.ID, err.Error())
		}
		return nil

	case FrameAck:
		if len(frame.Payload) < 8 {
			return nil
		}
		acked := int64(binary.BigEndian.Uint64(frame.Payload[0:8]))
		m.subsMu.Lock()
		sub := m.subs[frame.ID]
		m.subsMu.Unlock()
		if sub != nil {
			sub.sess.Lock()
			if acked > sub.consumer.ackOffset {
				sub.consumer.ackOffset = acked
			}
			sub.consumer.lastAckAt = time.Now()
			sub.sess.Unlock()
			sub.sess.signalFlow()
		}
		return nil

	case FrameVisibility:
		if len(frame.Payload) < 1 {
			return nil
		}
		visible := frame.Payload[0] != 0
		m.subsMu.Lock()
		sub := m.subs[frame.ID]
		m.subsMu.Unlock()
		if sub == nil {
			return nil
		}
		var sendReset bool
		var resetOffset int64
		sub.sess.Lock()
		wasVisible := sub.consumer.visible
		sub.consumer.visible = visible
		if visible && !wasVisible {
			sub.consumer.lastAckAt = time.Now()
			earliest := sub.sess.earliestOffsetLocked()
			gap := sub.sess.info.Offset - sub.consumer.sentOffset
			if sub.consumer.sentOffset < earliest || gap > HiddenDeltaLimit {
				target := max(earliest, sub.sess.info.Offset-HiddenDeltaLimit)
				sub.consumer.sentOffset = target
				sub.consumer.ackOffset = target
				sendReset = true
				resetOffset = target
			}
		}
		sub.sess.Unlock()
		if sendReset {
			if err := m.sendReset(frame.ID, resetOffset, ResetReasonUnhide); err != nil {
				return err
			}
		}
		sub.sess.signalFlow()
		if visible {
			sub.triggerWake()
		}
		return nil

	case FrameSaveSnapshot:
		if len(frame.Payload) < 12 {
			return nil
		}
		snap := screenSnapshot{
			Offset: int64(binary.BigEndian.Uint64(frame.Payload[0:8])),
			Cols:   binary.BigEndian.Uint16(frame.Payload[8:10]),
			Rows:   binary.BigEndian.Uint16(frame.Payload[10:12]),
			Data:   frame.Payload[12:],
		}
		_ = m.d.saveScreenSnapshot(frame.ID, s, snap)
		return nil
	}
	return nil
}

func (d *daemon) serveMux(w http.ResponseWriter, r *http.Request) {
	hj, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "Hijacking unsupported", http.StatusInternalServerError)
		return
	}
	conn, rw, err := hj.Hijack()
	if err != nil {
		return
	}
	defer conn.Close()

	if _, err := io.WriteString(rw, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: soviff-pty-mux\r\nConnection: Upgrade\r\n\r\n"); err != nil {
		return
	}
	if err := rw.Flush(); err != nil {
		return
	}

	m := &muxConn{
		d:    d,
		conn: conn,
		br:   rw.Reader,
		subs: map[string]*muxSub{},
	}
	defer m.closeAll()

	if d.ctx != nil {
		done := make(chan struct{})
		defer close(done)
		go func() {
			select {
			case <-d.ctx.Done():
				_ = conn.Close()
			case <-done:
			}
		}()
	}

	for {
		raw, err := ReadLengthPrefixed(m.br)
		if err != nil {
			return
		}
		frame, err := DecodeMuxFrame(raw)
		if err != nil {
			continue
		}
		if err := m.handleFrame(frame); err != nil {
			return
		}
	}
}

// MuxConn is a client-side full-duplex binary connection to ptyd's /mux endpoint.
type MuxConn struct {
	conn    net.Conn
	br      *bufio.Reader
	writeMu sync.Mutex
}

func (c *MuxConn) WriteRawFrame(raw []byte) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	return WriteLengthPrefixed(c.conn, raw)
}

func (c *MuxConn) ReadRawFrame() ([]byte, error) {
	return ReadLengthPrefixed(c.br)
}

func (c *MuxConn) Close() error {
	return c.conn.Close()
}

// DialMux ensures ptyd is running at the current protocol version and opens a binary /mux connection.
func (c *Client) DialMux(ctx context.Context, state string) (*MuxConn, error) {
	if _, err := c.Connect(ctx, state); err != nil {
		return nil, err
	}
	socket, release, err := socketPath(state)
	if err != nil {
		return nil, err
	}
	defer release()
	conn, err := (&net.Dialer{}).DialContext(ctx, "unix", socket)
	if err != nil {
		return nil, err
	}
	req := "GET /mux HTTP/1.1\r\nHost: ptyd\r\nConnection: Upgrade\r\nUpgrade: soviff-pty-mux\r\n\r\n"
	if _, err := io.WriteString(conn, req); err != nil {
		conn.Close()
		return nil, err
	}
	br := bufio.NewReaderSize(conn, 65536)
	statusLine, err := br.ReadString('\n')
	if err != nil {
		conn.Close()
		return nil, err
	}
	if !strings.Contains(statusLine, " 101 ") {
		conn.Close()
		return nil, fmt.Errorf("Unexpected mux upgrade response: %s", strings.TrimSpace(statusLine))
	}
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			conn.Close()
			return nil, err
		}
		if line == "\r\n" || line == "\n" {
			break
		}
	}
	return &MuxConn{conn: conn, br: br}, nil
}
