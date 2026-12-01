package main

import (
	"log"

	"github.com/stormhop/hunklo/apps/desktop/internal/api"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

func newNotificationDispatcher(
	focused func() bool,
	getSettings func() (api.AppSettings, error),
	threadTitle func(string) string,
	send func(notifications.NotificationOptions) error,
) func(string, string) {
	return func(threadID, kind string) {
		if focused() {
			return
		}
		settings, err := getSettings()
		if err != nil {
			return
		}
		body := ""
		switch kind {
		case "approval":
			if !settings.NotifyApproval {
				return
			}
			body = "An agent is waiting for approval"
		case "completed":
			if !settings.NotifyDone {
				return
			}
			body = "An agent finished a turn"
		default:
			return
		}
		title := threadTitle(threadID)
		if title == "" {
			title = "Hunklo"
		}
		if err := send(notifications.NotificationOptions{ID: threadID + ":" + kind, Title: title, Body: body, ThreadID: threadID}); err != nil {
			log.Printf("send desktop notification: %v", err)
		}
	}
}
