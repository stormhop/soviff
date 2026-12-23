package dirlink

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
)

func IsLink(path string, info fs.FileInfo) bool {
	if info.Mode()&fs.ModeSymlink != 0 {
		return true
	}
	if info.Mode()&fs.ModeIrregular == 0 || info.IsDir() {
		return false
	}
	_, err := os.Readlink(path)
	return !errors.Is(err, fs.ErrNotExist)
}

func Resolve(path string) (string, error) {
	path = filepath.Clean(path)
	for range 255 {
		next, err := followFirstLink(path)
		if err != nil {
			return "", err
		}
		if next == "" {
			return filepath.EvalSymlinks(path)
		}
		path = next
	}
	return "", errors.New("Too many directory links")
}

func followFirstLink(path string) (string, error) {
	volume := filepath.VolumeName(path)
	for end := len(volume) + 1; end <= len(path); end++ {
		if end < len(path) && !os.IsPathSeparator(path[end]) {
			continue
		}
		prefix := path[:end]
		info, err := os.Lstat(prefix)
		if err != nil {
			return "", err
		}
		if !IsLink(prefix, info) {
			continue
		}
		target, err := os.Readlink(prefix)
		if err != nil {
			return "", err
		}
		if target == "" {
			return "", errors.New("Directory link has no target")
		}
		switch {
		case filepath.IsAbs(target):
		case os.IsPathSeparator(target[0]):
			target = volume + target
		default:
			target = filepath.Join(filepath.Dir(prefix), target)
		}
		return filepath.Join(target, path[end:]), nil
	}
	return "", nil
}
