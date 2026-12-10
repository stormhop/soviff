//go:build !darwin || !cgo

package api

import (
	"context"
	"errors"
)

func developerPermissionsStatus() []DeveloperPermissionStatus {
	out := make([]DeveloperPermissionStatus, 0, len(developerPermissionOrder))
	for _, id := range developerPermissionOrder {
		out = append(out, DeveloperPermissionStatus{
			ID:     id,
			Status: "unsupported",
		})
	}
	return out
}

func requestDeveloperPermission(_ context.Context, id string) (DeveloperPermissionStatus, error) {
	if !validDeveloperPermissionID(id) {
		return DeveloperPermissionStatus{}, errors.New("Unknown developer permission")
	}
	return DeveloperPermissionStatus{ID: id, Status: "unsupported"}, nil
}
