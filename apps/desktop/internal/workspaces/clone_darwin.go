package workspaces

import "golang.org/x/sys/unix"

func clonePath(src, dst string) error { return unix.Clonefile(src, dst, 0) }
