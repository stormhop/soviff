package provider

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

const ToolDiffLimit = 256000

type ToolCallbacks struct {
	GitDiff   func(root, mode, base, head, path string) (string, error)
	ListFiles func(root, prefix string) ([]string, error)
}

func RunTool(root, name string, arguments json.RawMessage, cb ToolCallbacks) (string, error) {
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
		if cb.GitDiff == nil {
			return "", errors.New("git_diff tool is unavailable")
		}
		return cb.GitDiff(root, a.Mode, a.Base, a.Head, a.Path)
	}
	if name == "list_files" {
		if cb.ListFiles == nil {
			return "", errors.New("list_files tool is unavailable")
		}
		files, err := cb.ListFiles(root, a.Path)
		if err != nil {
			return "", err
		}
		b, err := json.Marshal(files)
		if len(b) > ToolDiffLimit {
			return "", errors.New("Too many files; narrow the path prefix")
		}
		return string(b), err
	}
	path, err := AgentPath(root, a.Path)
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

func ToolDefinitions(anthropic bool) []map[string]any {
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
