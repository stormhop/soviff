//go:build !windows

package api

import "github.com/kballard/go-shellquote"

func terminalShellArguments(raw string) ([]string, error) { return shellquote.Split(raw) }
