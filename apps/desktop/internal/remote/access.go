package remote

import (
	"context"
	"database/sql"
	"errors"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

type Permission uint8

const (
	Read Permission = 1 << iota
	ControlAgent
	Approve
	WriteFiles
	Git
	Terminal
	Review
)

type Grants map[string]Permission

func (g Grants) allows(project string, permission Permission) bool {
	switch permission {
	case Read, ControlAgent, Approve, WriteFiles, Git, Terminal, Review:
		return project != "" && g[project]&permission != 0
	default:
		return false
	}
}

var errDenied = errors.New("access denied")

type scope struct {
	db      *store.Store
	project string
	thread  string
}

func (s scope) status(ctx context.Context, grants Grants) (model.ThreadStatus, error) {
	if !grants.allows(s.project, Read) || s.thread == "" {
		return "", errDenied
	}
	status, err := s.db.ProjectChatStatus(ctx, s.project, s.thread)
	if errors.Is(err, sql.ErrNoRows) {
		return "", errDenied
	}
	return status, err
}

type event struct {
	Seq  uint64          `json:"seq"`
	Type model.EventType `json:"type"`
}

func (s scope) projectEvent(ev model.Event) (event, bool) {
	if ev.ThreadID != s.thread || ev.ThreadID == "" {
		return event{}, false
	}
	switch ev.Type {
	case model.EventThreadStatus, model.EventTurnStarted, model.EventTurnCompleted:
		return event{ev.Seq, ev.Type}, true
	default:
		return event{}, false
	}
}

type page struct {
	Events []event `json:"events"`
	Cursor uint64  `json:"cursor"`
}

func (s scope) replay(ctx context.Context, grants Grants, since uint64) (page, error) {
	if _, err := s.status(ctx, grants); err != nil {
		return page{}, err
	}
	rows, err := s.db.Replay(since, s.thread, 100)
	if err != nil {
		return page{}, err
	}
	result := page{Events: []event{}, Cursor: since}
	for _, ev := range rows {
		if ev.ThreadID != s.thread {
			return page{}, errDenied
		}
		result.Cursor = ev.Seq
		if msg, ok := s.projectEvent(ev); ok {
			result.Events = append(result.Events, msg)
		}
	}
	if _, err := s.status(ctx, grants); err != nil {
		return page{}, err
	}
	return result, nil
}
