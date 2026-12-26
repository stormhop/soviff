package main

import (
	"encoding/json"
	"github.com/stormhop/soviff/apps/desktop/internal/api"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/dock"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
	"net/url"
	"strconv"
	"strings"
)

func tasksRoute(provider, view string) string {
	q := url.Values{"screen": {"tasks"}}
	switch provider {
	case "Jira", "GitLab", "GitHub":
		q.Set("source", provider)
	}
	if provider == "GitLab" && view == "issues" {
		q.Set("view", view)
	}
	return "#" + q.Encode()
}

func notificationRoute(row store.Activity) string {
	q := url.Values{"screen": {"workspaces"}}
	if row.WorkspaceID != "" {
		q.Set("screen", "workspaces")
		q.Set("ws", row.WorkspaceID)
		if row.TabID != "" {
			q.Set("tab", row.TabID)
		}
	}
	return "#" + q.Encode()
}

func configureNotifications(srv *api.API, app *application.App, window *application.WebviewWindow, service *notifications.NotificationService) {
	configureNotificationPermission(srv, app, service)
	badge := dock.New()
	srv.Badge = func(n int) {
		if n == 0 {
			badge.RemoveBadge()
		} else {
			badge.SetBadge(strconv.Itoa(n))
		}
	}
	openRoute := func(route string) {
		encoded, _ := json.Marshal(route)
		window.Show()
		window.Focus()
		window.ExecJS("window.location.hash=" + string(encoded))
	}
	srv.OpenActivityTarget = func(row store.Activity) { openRoute(notificationRoute(row)) }
	srv.PopTasks = func(provider, view string) {
		route := tasksRoute(provider, view)
		if w, ok := app.Window.GetByName("tasks"); ok {
			encoded, _ := json.Marshal(route)
			w.ExecJS("window.location.hash=" + string(encoded))
			w.Show()
			w.Focus()
			return
		}
		app.Window.NewWithOptions(application.WebviewWindowOptions{Name: "tasks", Title: nativeText("Tasks"), Width: 1200, Height: 800, URL: "/?popout=tasks" + route})
	}
	srv.DeliverActivity = func(row store.Activity, s api.AppSettings) error {
		ok, err := service.RequestNotificationAuthorization()
		if err != nil {
			return notificationDeliveryError(err)
		}
		if !ok {
			return api.ErrNotificationsBlocked
		}
		if row.Kind == "bell" {
			row.Title = nativeText(row.Title)
		}
		if row.Kind == "completed" || row.Kind == "failed" {
			row.Body = nativeText(row.Body)
		}
		options := notifications.NotificationOptions{ID: row.ID, Title: row.Title, Body: row.Body, ThreadID: row.ThreadID, Data: map[string]interface{}{"route": notificationRoute(row)}}
		if s.NotificationSound != "System Default" {
			options.Sound = &notifications.NotificationSound{Silent: true}
		}
		if err := service.SendNotification(options); err != nil {
			return notificationDeliveryError(err)
		}
		window.ExecJS("window.dispatchEvent(new Event('soviff:notification-sound'))")
		return nil
	}
	service.OnNotificationResponse(func(r notifications.NotificationResult) {
		route, ok := r.Response.UserInfo["route"].(string)
		if !ok || r.Error != nil {
			return
		}
		openRoute(route)
	})
}

func notificationDeliveryError(err error) error {
	if strings.Contains(err.Error(), "Notifications are not allowed for this application") {
		return api.ErrNotificationsBlocked
	}
	return err
}
