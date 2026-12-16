//go:build !windows

package api

import (
	"os"
	"path/filepath"
)

func privateCredential(_ string, info os.FileInfo) bool { return info.Mode().Perm()&0077 == 0 }

func makeLoginBrowser(dir string) (string, error) {
	helper := filepath.Join(dir, "browser")
	return helper, os.WriteFile(helper, []byte("#!/bin/sh\numask 077\nprintf '%s' \"$1\" > \"$0.tmp\" && mv \"$0.tmp\" \"$0.link\"\n"), 0700)
}
