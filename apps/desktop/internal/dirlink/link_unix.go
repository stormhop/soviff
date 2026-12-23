//go:build !windows

package dirlink

import (
	"io/fs"
	"os"
	"path/filepath"
)

func Create(source, dest string) error { return os.Symlink(source, dest) }

func IsLink(_ string, info fs.FileInfo) bool { return info.Mode()&fs.ModeSymlink != 0 }

func Resolve(path string) (string, error) { return filepath.EvalSymlinks(path) }
