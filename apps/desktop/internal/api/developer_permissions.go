package api

import (
	"context"
	"errors"
	"os/exec"
	"runtime"
)

type DeveloperPermissionStatus struct {
	ID                   string `json:"id"`
	Status               string `json:"status"`
	OpenedSystemSettings bool   `json:"openedSystemSettings,omitempty"`
}

var developerPermissionOrder = []string{
	"microphone",
	"camera",
	"screen",
	"accessibility",
	"full-disk-access",
	"automation",
	"local-network",
	"usb",
	"bluetooth",
}

func developerPermissionSettingsURL(id string) string {
	switch id {
	case "microphone":
		return "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
	case "camera":
		return "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera"
	case "screen":
		return "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
	case "accessibility":
		return "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
	case "full-disk-access":
		return "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
	case "automation":
		return "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"
	case "local-network":
		return "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork"
	case "usb":
		return "x-apple.systempreferences:com.apple.preference.security?Privacy_USB"
	case "bluetooth":
		return "x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth"
	default:
		return "x-apple.systempreferences:com.apple.preference.security?Privacy"
	}
}

func openDeveloperPermissionSettings(ctx context.Context, id string) error {
	if runtime.GOOS != "darwin" {
		return errors.New("System Settings requires macOS")
	}
	return exec.CommandContext(ctx, "/usr/bin/open", developerPermissionSettingsURL(id)).Run()
}

func validDeveloperPermissionID(id string) bool {
	for _, item := range developerPermissionOrder {
		if item == id {
			return true
		}
	}
	return false
}
