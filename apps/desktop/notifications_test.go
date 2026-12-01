package main

import (
	"errors"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/api"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

func TestNotificationDispatcherFocusPreferencesAndEvents(t *testing.T) {
	settings := api.AppSettings{NotifyApproval: true, NotifyDone: true}
	focused := true
	var sent []notifications.NotificationOptions
	dispatch := newNotificationDispatcher(
		func() bool { return focused },
		func() (api.AppSettings, error) { return settings, nil },
		func(string) string { return "Thread title" },
		func(options notifications.NotificationOptions) error {
			sent = append(sent, options)
			return nil
		},
	)

	dispatch("thread-1", "approval")
	if len(sent) != 0 {
		t.Fatalf("focused window sent %d notifications", len(sent))
	}

	focused = false
	dispatch("thread-1", "approval")
	dispatch("thread-1", "completed")
	if len(sent) != 2 {
		t.Fatalf("sent %d notifications, want approval and completion", len(sent))
	}
	if sent[0].ID != "thread-1:approval" || sent[0].Title != "Thread title" || sent[0].Body != "An agent is waiting for approval" {
		t.Fatalf("approval notification = %#v", sent[0])
	}
	if sent[1].ID != "thread-1:completed" || sent[1].Body != "An agent finished a turn" {
		t.Fatalf("completion notification = %#v", sent[1])
	}

	settings.NotifyApproval = false
	settings.NotifyDone = false
	dispatch("thread-1", "approval")
	dispatch("thread-1", "completed")
	dispatch("thread-1", "other")
	if len(sent) != 2 {
		t.Fatalf("disabled preferences or unknown event sent notifications: %#v", sent)
	}
}

func TestNotificationDispatcherSkipsSettingsErrors(t *testing.T) {
	sent := false
	dispatch := newNotificationDispatcher(
		func() bool { return false },
		func() (api.AppSettings, error) { return api.AppSettings{}, errors.New("settings unavailable") },
		func(string) string { return "" },
		func(notifications.NotificationOptions) error {
			sent = true
			return nil
		},
	)
	dispatch("thread-1", "approval")
	if sent {
		t.Fatal("notification sent with unavailable settings")
	}
}
