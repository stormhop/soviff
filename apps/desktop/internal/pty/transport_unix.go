//go:build !windows

package pty

import (
	"bufio"
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func DaemonAvailable(state string) bool {
	if _, err := os.Stat(filepath.Join(state, "ptyd.sock")); err == nil {
		return true
	}
	matches, _ := filepath.Glob(filepath.Join(state, "ptyd", "scrollback", "*.bin"))
	return len(matches) > 0
}

func startDaemonAfterReplace() bool { return false }
func startDaemonProcess(state string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(exe, "--ptyd", state)
	detachProcess(cmd)
	if err = cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}

func socketPath(state string) (string, func(), error) {
	path := filepath.Join(state, "ptyd.sock")
	if len(path) < 100 {
		return path, func() {}, nil
	}
	dir, err := os.MkdirTemp("/tmp", "soviff-socket-")
	if err != nil {
		return "", nil, err
	}
	release := func() { os.RemoveAll(dir) }
	link := filepath.Join(dir, "state")
	if err = os.Symlink(state, link); err != nil {
		release()
		return "", nil, err
	}
	return filepath.Join(link, "ptyd.sock"), release, nil
}

func dialDaemon(ctx context.Context, state string) (net.Conn, error) {
	socket, release, err := socketPath(state)
	if err != nil {
		return nil, err
	}
	defer release()
	return (&net.Dialer{}).DialContext(ctx, "unix", socket)
}

func dialMux(ctx context.Context, state string) (*MuxConn, error) {
	socket, release, err := socketPath(state)
	if err != nil {
		return nil, err
	}
	defer release()
	conn, err := (&net.Dialer{}).DialContext(ctx, "unix", socket)
	if err != nil {
		return nil, err
	}
	req := "GET /mux HTTP/1.1\r\nHost: ptyd\r\nConnection: Upgrade\r\nUpgrade: soviff-pty-mux\r\n\r\n"
	if _, err = fmt.Fprint(conn, req); err != nil {
		conn.Close()
		return nil, err
	}
	br := bufio.NewReaderSize(conn, 65536)
	status, err := br.ReadString('\n')
	if err != nil {
		conn.Close()
		return nil, err
	}
	if !strings.Contains(status, " 101 ") {
		conn.Close()
		return nil, fmt.Errorf("Unexpected mux upgrade response: %s", strings.TrimSpace(status))
	}
	for {
		line, e := br.ReadString('\n')
		if e != nil {
			conn.Close()
			return nil, e
		}
		if line == "\r\n" || line == "\n" {
			break
		}
	}
	return &MuxConn{conn: conn, br: br}, nil
}
