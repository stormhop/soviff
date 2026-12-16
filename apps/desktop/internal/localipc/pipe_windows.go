package localipc

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net"
	"path/filepath"
	"strings"
	"time"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
)

func Name(state, service string) string {
	dir, err := filepath.Abs(state)
	if err != nil {
		dir = state
	}
	key := sha256.Sum256([]byte(service + "\x00" + strings.ToLower(filepath.Clean(dir))))
	return fmt.Sprintf(`\\.\pipe\soviff-%x`, key[:20])
}

func Listen(name string) (net.Listener, error) {
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	return winio.ListenPipe(name, &winio.PipeConfig{SecurityDescriptor: "D:P(A;;GA;;;" + u.User.Sid.String() + ")", InputBufferSize: 65536, OutputBufferSize: 65536})
}

func Dial(ctx context.Context, name string) (net.Conn, error) {
	if !strings.HasPrefix(name, `\\.\pipe\soviff-`) {
		return nil, fmt.Errorf("Invalid Soviff pipe name")
	}
	dial, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	return winio.DialPipeContext(dial, name)
}
