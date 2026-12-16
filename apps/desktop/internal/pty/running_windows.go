package pty

import (
	"context"
	"errors"
	"os"

	"golang.org/x/sys/windows"
)

func DaemonRunning(ctx context.Context, state string) (bool, error) {
	c, err := dialDaemon(ctx, state)
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, windows.ERROR_FILE_NOT_FOUND) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	c.Close()
	return true, nil
}
