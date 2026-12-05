//go:build !darwin

package main

import (
	"github.com/stormhop/hunklo/apps/desktop/internal/api"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

func configureNotificationPermission(*api.API, *application.App, *notifications.NotificationService) {
}
