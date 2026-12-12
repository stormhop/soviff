//go:build darwin && cgo

package api

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework AVFoundation -framework ApplicationServices -framework CoreGraphics -framework Foundation
int soviff_av_permission_status(int mediaType);
int soviff_av_request_permission(int mediaType);
int soviff_screen_permission_status(void);
int soviff_screen_request_permission(void);
int soviff_accessibility_status(void);
int soviff_accessibility_request(void);
*/
import "C"

import (
	"context"
	"errors"
	"os"
	"path/filepath"
)

func avStatusString(code C.int) string {
	switch code {
	case 3:
		return "granted"
	case 2:
		return "denied"
	case 1:
		return "restricted"
	case 0:
		return "not-determined"
	default:
		return "unknown"
	}
}

func fullDiskAccessStatus() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return "unknown"
	}
	candidates := []string{
		filepath.Join(home, "Library", "Application Support", "com.apple.TCC", "TCC.db"),
		filepath.Join(home, "Library", "Safari", "Bookmarks.plist"),
	}
	for _, path := range candidates {
		f, err := os.Open(path)
		if err == nil {
			_ = f.Close()
			return "granted"
		}
		if os.IsPermission(err) {
			return "denied"
		}
	}
	return "unknown"
}

func developerPermissionsStatus() []DeveloperPermissionStatus {
	out := make([]DeveloperPermissionStatus, 0, len(developerPermissionOrder))
	for _, id := range developerPermissionOrder {
		out = append(out, DeveloperPermissionStatus{
			ID:     id,
			Status: developerPermissionSingleStatus(id),
		})
	}
	return out
}

func developerPermissionSingleStatus(id string) string {
	switch id {
	case "microphone":
		return avStatusString(C.soviff_av_permission_status(0))
	case "camera":
		return avStatusString(C.soviff_av_permission_status(1))
	case "screen":
		if C.soviff_screen_permission_status() != 0 {
			return "granted"
		}
		return "not-determined"
	case "accessibility":
		if C.soviff_accessibility_status() != 0 {
			return "granted"
		}
		return "not-determined"
	case "full-disk-access":
		return fullDiskAccessStatus()
	default:
		return "unknown"
	}
}

func requestDeveloperPermission(ctx context.Context, id string) (DeveloperPermissionStatus, error) {
	if !validDeveloperPermissionID(id) {
		return DeveloperPermissionStatus{}, errors.New("Unknown developer permission")
	}
	switch id {
	case "microphone":
		if developerPermissionSingleStatus(id) == "not-determined" {
			granted := C.soviff_av_request_permission(0) != 0
			status := "denied"
			if granted {
				status = "granted"
			}
			return DeveloperPermissionStatus{ID: id, Status: status}, nil
		}
	case "camera":
		if developerPermissionSingleStatus(id) == "not-determined" {
			granted := C.soviff_av_request_permission(1) != 0
			status := "denied"
			if granted {
				status = "granted"
			}
			return DeveloperPermissionStatus{ID: id, Status: status}, nil
		}
	case "accessibility":
		if C.soviff_accessibility_request() != 0 {
			return DeveloperPermissionStatus{ID: id, Status: "granted"}, nil
		}
		return DeveloperPermissionStatus{ID: id, Status: developerPermissionSingleStatus(id)}, nil
	case "screen":
		if C.soviff_screen_request_permission() != 0 {
			return DeveloperPermissionStatus{ID: id, Status: "granted"}, nil
		}
	}
	if err := openDeveloperPermissionSettings(ctx, id); err != nil {
		return DeveloperPermissionStatus{}, err
	}
	return DeveloperPermissionStatus{
		ID:                   id,
		Status:               developerPermissionSingleStatus(id),
		OpenedSystemSettings: true,
	}, nil
}
