package api

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

func cleanRelativePath(path string) bool {
	if path == "." || !filepath.IsLocal(path) || strings.IndexByte(path, 0) >= 0 || filepath.Clean(path) != filepath.FromSlash(path) {
		return false
	}
	if runtime.GOOS == "windows" {
		for _, part := range strings.Split(filepath.ToSlash(path), "/") {
			if strings.TrimRight(part, ". ") != part || strings.EqualFold(part, "git~1") {
				return false
			}
		}
	}
	return true
}

func sameDirectory(first, second string) bool {
	if filepath.Clean(first) == filepath.Clean(second) {
		return true
	}
	if runtime.GOOS != "windows" {
		return false
	}
	a, err := os.Stat(first)
	if err != nil {
		return false
	}
	b, err := os.Stat(second)
	return err == nil && os.SameFile(a, b)
}

func fileURLPath(host, path string, windows bool) string {
	if !windows {
		return path
	}
	if host != "" && !strings.EqualFold(host, "localhost") {
		if len(host) == 2 && host[1] == ':' {
			return host + path
		}
		return "//" + host + path
	}
	if len(path) >= 4 && path[0] == '/' && path[2] == ':' && path[3] == '/' {
		return path[1:]
	}
	return path
}
