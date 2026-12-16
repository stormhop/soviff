//go:build !windows

package pty

import (
	"context"
	"os"
	"path/filepath"
)

func DaemonRunning(_ context.Context, state string) (bool, error) {
	_, err := os.Stat(filepath.Join(state, "ptyd.sock"))
	if os.IsNotExist(err) {
		return false, nil
	}
	return err == nil, err
}
