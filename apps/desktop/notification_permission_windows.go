package main

import (
	"context"
	"github.com/stormhop/soviff/apps/desktop/internal/api"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

func configureNotificationPermission(srv *api.API, _ *application.App, _ *notifications.NotificationService) {
	srv.NotificationPermission = func(context.Context) (string, error) {
		key, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\PushNotifications`, registry.QUERY_VALUE)
		if err == nil {
			defer key.Close()
			if value, _, e := key.GetIntegerValue("ToastEnabled"); e == nil && value == 0 {
				return "blocked", nil
			}
		}
		return "enabled", nil
	}
	srv.OpenNotificationSettings = func() error {
		path, err := windows.UTF16PtrFromString("ms-settings:notifications")
		if err != nil {
			return err
		}
		return windows.ShellExecute(0, nil, path, nil, nil, windows.SW_SHOWNORMAL)
	}
}
