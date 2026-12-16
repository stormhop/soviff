package orchestration

import (
	"context"
	"net"

	"github.com/stormhop/soviff/apps/desktop/internal/localipc"
)

func RuntimePath(state string) string                                { return localipc.Name(state, "runtime") }
func dialRuntime(ctx context.Context, path string) (net.Conn, error) { return localipc.Dial(ctx, path) }
func listenRuntime(state string) (net.Listener, string, func(), error) {
	path := RuntimePath(state)
	l, err := localipc.Listen(path)
	return l, path, func() {}, err
}
