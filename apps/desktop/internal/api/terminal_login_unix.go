//go:build !windows

package api

import "github.com/kballard/go-shellquote"

func terminalLoginCommand(binary string, args, overrides []string) (string, []string) {
	if len(overrides) == 0 {
		return binary, args
	}
	return "/usr/bin/env", append(append(append([]string{}, overrides...), binary), args...)
}

func loginCommandText(binary string, args, overrides []string) string {
	return shellquote.Join(append(append(append([]string{"env"}, overrides...), binary), args...)...)
}

func platformAgentPath(p Provider) (string, error) { return executable(p.Binary) }
