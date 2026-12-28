package api

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"log"
	"strings"
)

var ErrNotificationsBlocked = errors.New("Allow notifications in system settings")

func (a *API) WatchActivity(ctx context.Context, focused func() bool) {
	db := a.Harness.DB()
	if db == nil {
		return
	}
	events, unsubscribe := db.Hub().Subscribe(512)
	refreshBadge := func() {
		if a.Badge != nil {
			if n, e := db.UnreadActivity(); e == nil {
				a.Badge(n)
			}
		}
	}
	go func() {
		defer func() { unsubscribe() }()
		refreshBadge()
		for {
			select {
			case <-ctx.Done():
				return
			case ev, ok := <-events:
				if !ok {
					if ctx.Err() != nil {
						return
					}
					unsubscribe()
					events, unsubscribe = db.Hub().Subscribe(512)
					refreshBadge()
					continue
				}
				if ev.Type != "activity.created" && ev.Type != "activity.updated" && ev.Type != "workspace.removed" && ev.Type != "workspace.created" {
					continue
				}
				refreshBadge()
				if ev.Type != "activity.created" {
					continue
				}
				var row store.Activity
				if json.Unmarshal(ev.Data, &row) != nil {
					continue
				}
				active, _ := a.focusedWorkspace.Load().(string)
				activeChat, _ := a.focusedChat.Load().(string)
				viewing := focused() && (row.WorkspaceID != "" && active == row.WorkspaceID ||
					row.WorkspaceID == "" && row.ThreadID != "" && row.ThreadID == activeChat)
				if viewing && row.WorkspaceID != "" {
					if e := db.ChangeActivity("visit", nil, row.WorkspaceID); e != nil {
						log.Print(e)
					}
				}
				settings, err := a.GetSettings()
				if err != nil {
					continue
				}
				muted := false
				if row.WorkspaceID != "" {
					workspace, err := db.Workspace(row.WorkspaceID)
					if err != nil {
						continue
					}
					project, err := db.Project(workspace.ProjectID)
					if err != nil {
						continue
					}
					settings = settings.ForSpace(project.SpaceID)
					muted = workspace.IsMuted
				} else if row.ThreadID == "" {
					continue
				}
				if row.ThreadID != "" {
					muted, err = db.ThreadNotificationsMuted(row.ThreadID, muted)
				}
				if err != nil || !shouldNotify(settings, row.Kind, muted, viewing) {
					continue
				}
				if a.DeliverActivity != nil {
					if e := a.DeliverActivity(row, settings); e != nil {
						log.Printf("send desktop notification: %v", e)
					}
				}
			}
		}
	}()
}

func shouldNotify(s AppSettings, kind string, muted, viewing bool) bool {
	if !s.NotificationsEnabled || muted || s.SuppressWhileFocused && viewing {
		return false
	}
	if strings.HasPrefix(kind, "service.") {
		return s.NotifyServices && (kind != "service.checks.failed" || s.NotifyChecks)
	}
	switch kind {
	case "question", "approval":
		return s.NotifyApproval
	case "completed", "failed", "setup.failed":
		return s.NotifyDone
	case "checks.failed":
		return s.NotifyChecks
	case "bell":
		return s.NotifyBell
	}
	return false
}
