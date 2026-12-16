//go:build !windows

package dirlink

import "os"

func Create(source, dest string) error { return os.Symlink(source, dest) }
