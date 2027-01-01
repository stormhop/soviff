package remote

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

type frame struct {
	store.ChatSync
	Session string `json:"session"`
	Base    uint64 `json:"base"`
}

func (s scope) sync(ctx context.Context, grants Grants, since uint64) (store.ChatSync, error) {
	if !grants.allows(s.project, Read) || s.thread == "" {
		return store.ChatSync{}, errDenied
	}
	update, err := s.db.SyncProjectChat(ctx, s.project, s.thread, since)
	if errors.Is(err, sql.ErrNoRows) {
		return store.ChatSync{}, errDenied
	}
	return update, err
}

func (s scope) subscribe(ctx context.Context, grants Grants, since uint64, send func(frame) error) error {
	if _, err := s.status(ctx, grants); err != nil {
		return err
	}
	hub := s.db.Hub()
	ch, unsubscribe := hub.SubscribeThread(s.thread, 128)
	defer func() { unsubscribe() }()
	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()
	reset := false
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		cursor := since
		if reset {
			cursor = 0
		}
		update, err := s.sync(ctx, grants, cursor)
		if err != nil {
			return err
		}
		if err := send(frame{ChatSync: update, Base: since}); err != nil {
			return err
		}
		since = update.Seq
		reset = false
	wait:
		for {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-heartbeat.C:
				break wait
			case ev, ok := <-ch:
				if !ok {
					unsubscribe()
					if hub.Closed() {
						return errors.New("event store closed")
					}
					ch, unsubscribe = hub.SubscribeThread(s.thread, 128)
					reset = true
					break wait
				}
				if ev.Seq == 0 {
					reset = true
					break wait
				}
				if ev.Seq > since {
					break wait
				}
			}
		}
	}
}

func (s scope) stream(w http.ResponseWriter, r *http.Request, session *session, since uint64) {
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(128)
	ctx := c.CloseRead(r.Context())
	lastPing := time.Now()
	err = s.subscribe(ctx, Grants{session.Project: Read}, since, func(f frame) error {
		write, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		if time.Since(lastPing) >= 15*time.Second {
			if err := c.Ping(write); err != nil {
				return err
			}
			lastPing = time.Now()
		}
		f.Session = session.streamID
		return wsjson.Write(write, c, f)
	})
	if errors.Is(err, errDenied) {
		c.Close(websocket.StatusPolicyViolation, "Access denied")
	}
}
