package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

const agentDiffLimit = 256000

func agentPath(root, path string) (string, error) {
	if path == "" || filepath.IsAbs(path) {
		return "", errors.New("Use a relative repository path")
	}
	clean := filepath.Clean(path)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", errors.New("Path must name a file inside the repository")
	}
	current := root
	for _, part := range strings.Split(clean, string(filepath.Separator)) {
		if strings.EqualFold(part, ".git") {
			return "", errors.New("Git metadata is protected")
		}
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return "", err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return "", errors.New("Symbolic links are not available to API agents")
		}
	}
	return current, nil
}

func canonicalEventPath(repo, path string) string {
	if path == "" {
		return ""
	}
	root, err := Root(repo)
	if err != nil {
		return ""
	}
	full := path
	if !filepath.IsAbs(full) {
		full = filepath.Join(root, full)
	}
	full, err = filepath.Abs(full)
	if err != nil {
		return ""
	}
	resolved, resolveErr := filepath.EvalSymlinks(full)
	if resolveErr == nil {
		full = resolved
	} else {
		parent, parentErr := filepath.EvalSymlinks(filepath.Dir(full))
		if parentErr != nil {
			return ""
		}
		full = filepath.Join(parent, filepath.Base(full))
	}
	relative, err := filepath.Rel(root, full)
	if err != nil || relative == "." || relative == ".." || filepath.IsAbs(relative) || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return ""
	}
	relative = filepath.ToSlash(filepath.Clean(relative))
	if _, err := agentPath(root, relative); err != nil {
		return ""
	}
	return relative
}

func agentTool(root, name string, arguments json.RawMessage) (string, error) {
	var a struct {
		Path    string `json:"path"`
		Content string `json:"content"`
		OldText string `json:"old_text"`
		NewText string `json:"new_text"`
		Mode    string `json:"mode"`
		Base    string `json:"base"`
		Head    string `json:"head"`
	}
	if err := json.Unmarshal(arguments, &a); err != nil {
		return "", err
	}
	if name == "git_diff" {
		return agentGitDiff(root, a.Mode, a.Base, a.Head, a.Path)
	}
	if name == "list_files" {
		files, err := git(root, "ls-files", "--cached", "--others", "--exclude-standard", "-z")
		if err != nil {
			return "", err
		}
		result := []string{}
		for _, p := range strings.Split(files, "\x00") {
			if p != "" && strings.HasPrefix(p, a.Path) {
				result = append(result, p)
			}
		}
		b, err := json.Marshal(result)
		if len(b) > 256000 {
			return "", errors.New("Too many files; narrow the path prefix")
		}
		return string(b), err
	}
	path, err := agentPath(root, a.Path)
	if err != nil {
		return "", err
	}
	fs, err := os.OpenRoot(root)
	if err != nil {
		return "", err
	}
	defer fs.Close()
	path, err = filepath.Rel(root, path)
	if err != nil {
		return "", err
	}
	switch name {
	case "read_file", "edit_file":
		info, err := fs.Stat(path)
		if err != nil {
			return "", err
		}
		if !info.Mode().IsRegular() || info.Size() > 256000 {
			return "", errors.New("Read/edit supports text files up to 256 KB")
		}
		b, err := fs.ReadFile(path)
		if err != nil {
			return "", err
		}
		if !utf8.Valid(b) || strings.ContainsRune(string(b), 0) {
			return "", errors.New("Binary files are not supported")
		}
		if name == "read_file" {
			return string(b), nil
		}
		if a.OldText == "" || strings.Count(string(b), a.OldText) != 1 {
			return "", errors.New("old_text must match exactly once; read the file again")
		}
		text := strings.Replace(string(b), a.OldText, a.NewText, 1)
		if len(text) > 1024*1024 {
			return "", errors.New("File exceeds 1 MB")
		}
		if err := fs.WriteFile(path, []byte(text), info.Mode().Perm()); err != nil {
			return "", err
		}
		return "Updated " + a.Path, nil
	case "write_file":
		if len(a.Content) > 1024*1024 {
			return "", errors.New("File exceeds 1 MB")
		}
		if _, err := fs.Lstat(path); err == nil {
			return "", errors.New("File already exists; use edit_file to preserve existing content")
		} else if !os.IsNotExist(err) {
			return "", err
		}
		if err := fs.MkdirAll(filepath.Dir(path), 0755); err != nil {
			return "", err
		}
		f, err := fs.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
		if err != nil {
			return "", err
		}
		_, err = f.WriteString(a.Content)
		closeErr := f.Close()
		if err != nil {
			return "", err
		}
		if closeErr != nil {
			return "", closeErr
		}
		return "Created " + a.Path, nil
	default:
		return "", fmt.Errorf("Unknown tool: %s", name)
	}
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

func agentTools(anthropic bool) []map[string]any {
	definitions := []struct {
		name, description string
		fields, required  []string
	}{
		{"list_files", "List repository files, excluding ignored files. path is an optional prefix.", []string{"path"}, []string{}},
		{"git_diff", "Read Git comparison paths and unified diffs. mode is working, staged, unstaged, branch, or commit. base, head, and path are optional except commit mode requires head. Without path, list changed paths and statuses.", []string{"mode", "base", "head", "path"}, []string{}},
		{"read_file", "Read a UTF-8 repository file, at most 256 KB.", []string{"path"}, []string{"path"}},
		{"edit_file", "Replace one exact unique old_text occurrence with new_text in an existing file.", []string{"path", "old_text", "new_text"}, []string{"path", "old_text", "new_text"}},
		{"write_file", "Create a new UTF-8 file. Existing files must be changed with edit_file.", []string{"path", "content"}, []string{"path", "content"}},
	}
	result := []map[string]any{}
	for _, d := range definitions {
		properties := map[string]any{}
		for _, field := range d.fields {
			properties[field] = map[string]string{"type": "string"}
		}
		schema := map[string]any{"type": "object", "properties": properties, "required": d.required, "additionalProperties": false}
		if anthropic {
			result = append(result, map[string]any{"name": d.name, "description": d.description, "input_schema": schema})
		} else {
			result = append(result, map[string]any{"type": "function", "function": map[string]any{"name": d.name, "description": d.description, "parameters": schema}})
		}
	}
	return result
}
