package github

import (
	"context"
	"os/exec"
	"strings"
	"time"
)

type logTail []byte

func (t *logTail) Write(p []byte) (int, error) {
	n := len(p)
	if n >= 64000 {
		*t = append((*t)[:0], p[n-64000:]...)
	} else {
		discard := max(0, len(*t)+n-64000)
		if discard > 0 {
			*t = (*t)[:copy(*t, (*t)[discard:])]
		}
		*t = append(*t, p...)
	}
	return n, nil
}
func ReadLog(ctx context.Context, dir, binary string, args ...string) (string, error) {
	ctx, done := context.WithTimeout(ctx, 20*time.Second)
	defer done()
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Dir = dir
	tail := make(logTail, 0, 64000)
	cmd.Stdout = &tail
	err := cmd.Run()
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	return strings.ToValidUTF8(string(tail), ""), err
}
