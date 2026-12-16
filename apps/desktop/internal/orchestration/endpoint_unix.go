//go:build !windows

package orchestration

import (
	"context"
	"net"
	"os"
	"path/filepath"
)

func RuntimePath(state string) string { return filepath.Join(state, "runtime.sock") }

func dialRuntime(ctx context.Context, path string) (net.Conn, error) {
	return (&net.Dialer{}).DialContext(ctx, "unix", path)
}

func listenRuntime(state string) (net.Listener, string, func(), error) {
	path := RuntimePath(state)
	cleanup := func() {}
	if len(path) >= 100 {
		dir, err := os.MkdirTemp("/tmp", "hk-runtime-")
		if err != nil {
			return nil, "", nil, err
		}
		cleanup = func() { os.RemoveAll(dir) }
		if err = os.Symlink(state, filepath.Join(dir, "state")); err != nil {
			cleanup()
			return nil, "", nil, err
		}
		path = filepath.Join(dir, "state", "runtime.sock")
	}
	lock, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		cleanup()
		return nil, "", nil, err
	}
	if err = lockFileExclusive(lock); err != nil {
		lock.Close()
		cleanup()
		return nil, "", nil, err
	}
	if st, e := os.Lstat(path); e == nil && st.Mode()&os.ModeSocket != 0 {
		os.Remove(path)
	}
	l, err := net.Listen("unix", path)
	if err != nil {
		lock.Close()
		cleanup()
		return nil, "", nil, err
	}
	if err = os.Chmod(path, 0600); err != nil {
		l.Close()
		lock.Close()
		cleanup()
		return nil, "", nil, err
	}

	return l, path, func() { lock.Close(); cleanup() }, nil
}
