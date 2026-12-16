//go:build !windows && !darwin

package main

import (
	"github.com/stormhop/soviff/apps/desktop/internal/api"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

func configureNotificationPermission(*api.API, *application.App, *notifications.NotificationService) {
}
