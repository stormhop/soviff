package api

import (
	"strings"

	"golang.org/x/sys/windows"
)

func terminalShellArguments(raw string) ([]string, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	words, err := windows.DecomposeCommandLine("shell " + raw)
	if err != nil {
		return nil, err
	}
	return words[1:], nil
}
