package main

import (
	"context"
	"syscall"

	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func openCLILogin(ctx context.Context, binary string, args []string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	cmd := provider.Command(binary, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000010}
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}
