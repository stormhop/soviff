package remote

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

const (
	alertDelay   = 8 * time.Second
	phoneVisible = 7 * time.Second
)

var alertRetries = []time.Duration{5 * time.Second, 30 * time.Second, 2 * time.Minute}

func alertKind(kind string) string {
	switch kind {
	case "approval", "question", "completed", "failed":
		return kind
	}
	return ""
}

func (p *registry) watchAlerts(sharing func() bool) {
	if p.db == nil {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	p.mu.Lock()
	if p.closed || p.stopAlerts != nil {
		p.mu.Unlock()
		cancel()
		return
	}
	p.stopAlerts = cancel
	p.mu.Unlock()
	hub := p.db.Hub()
	events, unsubscribe := hub.Subscribe(512)
	go func() {
		defer func() { unsubscribe() }()
		for {
			select {
			case <-ctx.Done():
				return
			case event, ok := <-events:
				if !ok {
					if ctx.Err() != nil || hub.Closed() {
						return
					}
					unsubscribe()
					events, unsubscribe = hub.Subscribe(512)
					continue
				}
				if event.Type != "activity.created" {
					continue
				}
				var row store.Activity
				if json.Unmarshal(event.Data, &row) != nil || row.ThreadID == "" || alertKind(row.Kind) == "" {
					continue
				}
				for _, s := range p.listeners() {
					go p.alert(ctx, s, row, sharing)
				}
			}
		}
	}()
}

func (p *registry) listeners() []*session {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.expire(p.now())
	var result []*session
	for _, s := range p.sessions {
		if s.push.Endpoint != "" {
			result = append(result, s)
		}
	}
	return result
}

func (p *registry) alert(parent context.Context, s *session, row store.Activity, sharing func() bool) {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	stop := context.AfterFunc(s.ctx, cancel)
	defer stop()
	p.mu.Lock()
	wait := p.alertDelay
	p.mu.Unlock()
	for attempt := 0; ; attempt++ {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		p.mu.Lock()
		target, project, visible, client := s.push, s.Project, p.now().Sub(s.Last) < phoneVisible, p.pushClient
		p.mu.Unlock()
		if target.Endpoint == "" || visible || sharing != nil && !sharing() {
			return
		}
		pending, err := p.db.AlertPending(ctx, project, row.ID)
		if err != nil || !pending {
			return
		}
		request, done := context.WithTimeout(ctx, 15*time.Second)
		err = target.send(request, client, pushMessage{Kind: alertKind(row.Kind), Thread: row.ThreadID}, p.now())
		done()
		if err == nil || ctx.Err() != nil {
			return
		}
		if errors.Is(err, errPushGone) {
			p.dropPush(s, target.Endpoint)
			return
		}
		if errors.Is(err, errPushRejected) || attempt == len(alertRetries) {
			log.Printf("send phone notification: %v", err)
			return
		}
		wait = alertRetries[attempt]
	}
}
