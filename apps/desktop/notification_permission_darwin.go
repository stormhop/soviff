package main

import (
	"context"
	"errors"
	"net/url"
	"runtime"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ebitengine/purego/objc"
	"github.com/stormhop/soviff/apps/desktop/internal/api"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

func configureNotificationPermission(srv *api.API, app *application.App, service *notifications.NotificationService) {
	bundleID := macNotificationBundleID()
	if bundleID == "" || objc.GetClass("UNUserNotificationCenter") == 0 {
		return
	}

	var prompt sync.Once
	var refused atomic.Bool
	srv.NotificationPermission = func(ctx context.Context) (string, error) {
		permission, err := readMacNotificationPermission(ctx)
		if err != nil || permission != "awaiting-permission" {
			return permission, err
		}
		prompt.Do(func() {
			go func() {
				allowed, err := service.RequestNotificationAuthorization()
				if err != nil {
					refused.Store(errors.Is(notificationDeliveryError(err), api.ErrNotificationsBlocked))
				} else if !allowed {
					refused.Store(true)
				}
			}()
		})
		if refused.Load() {
			return "blocked", nil
		}
		return permission, nil
	}
	srv.OpenNotificationSettings = func() error {
		query := url.Values{"id": {bundleID}}
		return app.Browser.OpenURL("x-apple.systempreferences:com.apple.Notifications-Settings.extension?" + query.Encode())
	}
}

func macNotificationBundleID() string {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	pool := objc.ID(objc.GetClass("NSAutoreleasePool")).Send(objc.RegisterName("new"))
	defer pool.Send(objc.RegisterName("drain"))
	bundle := objc.ID(objc.GetClass("NSBundle")).Send(objc.RegisterName("mainBundle"))
	identifier := bundle.Send(objc.RegisterName("bundleIdentifier"))
	return objc.Send[string](identifier, objc.RegisterName("UTF8String"))
}

func readMacNotificationPermission(ctx context.Context) (string, error) {
	const (
		notDetermined = iota
		denied
		authorized
		provisional
		ephemeral
	)
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	status := make(chan int, 1)
	block := objc.NewBlock(func(_ objc.Block, settings objc.ID) {
		status <- int(settings.Send(objc.RegisterName("authorizationStatus")))
	})
	defer block.Release()
	center := objc.ID(objc.GetClass("UNUserNotificationCenter")).Send(objc.RegisterName("currentNotificationCenter"))
	center.Send(objc.RegisterName("getNotificationSettingsWithCompletionHandler:"), block)

	select {
	case value := <-status:
		switch value {
		case notDetermined:
			return "awaiting-permission", nil
		case denied:
			return "blocked", nil
		case authorized, provisional, ephemeral:
			return "enabled", nil
		default:
			return "unsupported", nil
		}
	case <-ctx.Done():
		return "", ctx.Err()
	}
}
