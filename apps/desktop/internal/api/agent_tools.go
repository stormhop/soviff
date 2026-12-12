package api

import (
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func agentPath(root, path string) (string, error) {
	return provider.AgentPath(root, path)
}

func agentListFiles(root, prefix string) ([]string, error) {
	files, err := git(root, "ls-files", "--cached", "--others", "--exclude-standard", "-z")
	if err != nil {
		return nil, err
	}
	result := []string{}
	for _, p := range strings.Split(files, "\x00") {
		if p != "" && strings.HasPrefix(p, prefix) {
			result = append(result, p)
		}
	}
	return result, nil
}
