//go:build darwin

package api

import "golang.org/x/sys/unix"

func onReadOnlyVolume(path string) bool {
	var stat unix.Statfs_t
	return unix.Statfs(path, &stat) == nil && stat.Flags&unix.MNT_RDONLY != 0
}

func exchangePaths(a, b string) error {
	return unix.RenamexNp(a, b, unix.RENAME_SWAP)
}
