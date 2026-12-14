//go:build windows

package pty

import (
	"context"
	"errors"
)

type MuxConn struct{}

func (*MuxConn) WriteRawFrame([]byte) error {
	return errors.New("Terminal daemon is not supported on Windows")
}

func (*MuxConn) ReadRawFrame() ([]byte, error) {
	return nil, errors.New("Terminal daemon is not supported on Windows")
}

func (*MuxConn) Close() error {
	return nil
}

func (*Client) DialMux(context.Context, string) (*MuxConn, error) {
	return nil, errors.New("Terminal daemon is not supported on Windows")
}

func RunningLimit() int {
	return 128
}

func Serve(string) error {
	return errors.New("Terminal daemon is not supported on Windows")
}
