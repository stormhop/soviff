//go:build windows

package pty

import (
	"bufio"
	"context"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/localipc"
)

func DaemonAvailable(state string) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	c, err := localipc.Dial(ctx, daemonPipe(state))
	if err != nil {
		matches, _ := filepath.Glob(filepath.Join(state, "ptyd", "scrollback", "*.bin"))
		return len(matches) > 0
	}
	c.Close()
	return true
}

func startDaemonAfterReplace() bool { return true }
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

func daemonPipe(state string) string { return localipc.Name(state, "ptyd") }

func dialDaemon(ctx context.Context, state string) (net.Conn, error) {
	return localipc.Dial(ctx, daemonPipe(state))
}

func socketPath(state string) (string, func(), error) { return daemonPipe(state), func() {}, nil }

func dialMux(ctx context.Context, state string) (*MuxConn, error) {
	conn, err := localipc.Dial(ctx, localipc.Name(state, "ptyd-mux"))
	if err != nil {
		return nil, err
	}
	return &MuxConn{conn: conn, br: bufio.NewReaderSize(conn, 65536)}, nil
}
