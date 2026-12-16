//go:build !windows

package workspaces

func archiveCommand(script string) (string, []string, error) {
	return "/bin/bash", []string{"-c", script}, nil
}
