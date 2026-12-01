package api

import (
	"encoding/json"
	"errors"
	"strings"

	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
)

const agentDiffLimit = provider.ToolDiffLimit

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

func agentTool(root, name string, arguments json.RawMessage) (string, error) {
	return provider.RunTool(root, name, arguments, provider.ToolCallbacks{
		GitDiff:   agentGitDiff,
		ListFiles: agentListFiles,
	})
}

func agentGitDiff(root, mode, base, head, path string) (string, error) {
	query := Query{Repo: root, Mode: mode, Base: base, Head: head, Path: path}
	if path == "" {
		snapshot, err := Status(query)
		if err != nil {
			return "", err
		}
		files := make([]File, 0, len(snapshot.Files))
		for _, file := range snapshot.Files {
			if _, err := agentPath(snapshot.Repo, file.Path); err == nil {
				files = append(files, file)
			}
		}
		result, err := json.Marshal(files)
		if err != nil {
			return "", err
		}
		if len(result) > agentDiffLimit {
			return "", errors.New("Changed file list exceeds 256 KB; specify a path comparison")
		}
		return string(result), nil
	}
	if _, err := agentPath(root, path); err != nil {
		return "", err
	}
	diff, err := ReadDiff(query)
	if err != nil {
		return "", err
	}
	if diff.Binary {
		return "Binary file " + path + " has changes; textual diff is unavailable.", nil
	}
	var result strings.Builder
	result.WriteString("--- a/")
	result.WriteString(path)
	result.WriteString("\n+++ b/")
	result.WriteString(path)
	result.WriteByte('\n')
	for _, line := range diff.Metadata {
		result.WriteString(line)
		result.WriteByte('\n')
	}
	if len(diff.Lines) == 0 {
		result.WriteString("No textual changes. The file is empty or has a metadata-only change.\n")
		return result.String(), nil
	}
	for _, line := range diff.Lines {
		switch line.Kind {
		case "hunk":
			result.WriteString(line.Text)
		case "add":
			result.WriteByte('+')
			result.WriteString(line.Text)
		case "delete":
			result.WriteByte('-')
			result.WriteString(line.Text)
		case "context":
			result.WriteByte(' ')
			result.WriteString(line.Text)
		case "meta":
			result.WriteString(line.Text)
		}
		result.WriteByte('\n')
		if result.Len() > agentDiffLimit {
			return "", errors.New("Git diff exceeds 256 KB; compare a smaller file")
		}
	}
	if result.Len() > agentDiffLimit {
		return "", errors.New("Git diff exceeds 256 KB; compare a smaller file")
	}
	return result.String(), nil
}
