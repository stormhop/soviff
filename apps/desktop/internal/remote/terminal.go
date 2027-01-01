package remote

import (
	"context"
	"encoding/binary"
	"strconv"
	"time"

	"github.com/coder/websocket"
)

const allTerminals = "@terminals"

type TerminalRef struct {
	ID        string `json:"-"`
	Workspace string `json:"workspace"`
	Created   int64  `json:"-"`
	Key       string `json:"key"`
	Title     string `json:"title"`
}
type Terminals interface {
	RemoteTerminals(context.Context, string) ([]TerminalRef, error)
	TerminalInput(context.Context, string, TerminalRef, []byte) error
	TerminalOutput(context.Context, string, TerminalRef, int64, func(int64, []byte) error) error
}

func (p *pairing) terminals(project string) ([]TerminalRef, error) {
	service, ok := p.agents.(Terminals)
	if !ok {
		return nil, errDenied
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	return service.RemoteTerminals(ctx, project)
}

func (h handler) terminalSocket(parent context.Context, ws *websocket.Conn, c *channel, s *session, since int64, key string) {
	service, ok := s.agents.(Terminals)
	if !ok {
		return
	}
	var term TerminalRef
	if s.TerminalKey == allTerminals {
		terms, err := h.pair.terminals(s.Project)
		if err != nil {
			return
		}
		for _, v := range terms {
			if v.Key == key {
				term = v
				break
			}
		}
		if term.ID == "" {
			return
		}
	} else {
		if s.Terminal == nil || key != "" && key != s.Terminal.Key {
			return
		}
		term = *s.Terminal
	}
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	unbind := context.AfterFunc(s.ctx, cancel)
	defer unbind()
	ws.SetReadLimit(65536 + 16)
	go func() {
		defer cancel()
		for seq := uint64(1); seq != 0; seq++ {
			typ, packet, err := ws.Read(ctx)
			if err != nil || typ != websocket.MessageBinary || !s.Input {
				return
			}
			var nonce [12]byte
			nonce[0] = 1
			binary.BigEndian.PutUint64(nonce[4:], seq)
			data, err := c.Open(nil, nonce[:], packet, nil)
			if err != nil || len(data) == 0 || ctx.Err() != nil {
				return
			}
			if service.TerminalInput(ctx, s.Project, term, data) != nil {
				return
			}
		}
	}()
	send := func(value any) error {
		body, err := c.seal(value)
		if err != nil {
			return err
		}
		write, done := context.WithTimeout(ctx, 10*time.Second)
		defer done()
		return ws.Write(write, websocket.MessageBinary, body)
	}
	if send(map[string]any{"ready": true, "key": term.Key}) != nil {
		return
	}
	_ = service.TerminalOutput(ctx, s.Project, term, since, func(end int64, b []byte) error {
		if len(b) == 0 {
			return send(map[string]any{"exit": end})
		}
		return send(map[string]any{"end": strconv.FormatInt(end, 10), "data": b})
	})
}
