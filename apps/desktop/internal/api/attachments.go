package api

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func projectAttachment(repo, path string) (model.Attachment, error) {
	root, err := Root(repo)
	if err != nil {
		return model.Attachment{}, err
	}
	return chatAttachment(root, path)
}

func chatAttachment(root, path string) (model.Attachment, error) {
	filename, err := agentPath(root, path)
	if err != nil {
		return model.Attachment{}, err
	}
	info, err := os.Lstat(filename)
	if err == nil && info.IsDir() {
		return model.Attachment{Kind: "folder", Path: filepath.Clean(path)}, nil
	}
	if err != nil || !info.Mode().IsRegular() {
		return model.Attachment{}, errors.New("Choose a regular file in this project")
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		return model.Attachment{}, err
	}
	defer dir.Close()
	file, err := dir.Open(path)
	if err != nil {
		return model.Attachment{}, err
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, 64001))
	if err != nil {
		return model.Attachment{}, err
	}
	if len(content) > 64000 || !utf8.Valid(content) || bytes.IndexByte(content, 0) >= 0 {
		return model.Attachment{}, errors.New("Text attachments must fit within 64,000 bytes")
	}
	return model.Attachment{Kind: "file", Path: path, Content: string(content)}, nil
}

func validateAttachments(input []model.Attachment, images bool) error {
	for _, a := range input {
		switch a.Kind {
		case "file", "folder", "review_comments", "diff", "issue":
		case "image":
			if !images {
				return errors.New("This provider does not accept images")
			}
			data, err := base64.StdEncoding.DecodeString(a.Content)
			if err != nil || len(data) == 0 || len(data) > 5<<20 || !strings.HasPrefix(a.MimeType, "image/") || http.DetectContentType(data) != a.MimeType {
				return errors.New("Invalid image attachment")
			}
		default:
			return errors.New("Unknown attachment kind")
		}
	}
	return nil
}

func (a *API) composerPaths(ctx context.Context, req Request, attachment bool) (any, error) {
	if req.WorkspaceID == "" {
		if attachment {
			return projectAttachment(req.Repo, req.Path)
		}
		root, err := Root(req.Repo)
		if err != nil {
			return nil, err
		}
		files, err := agentListFiles(root, req.Path)
		return files[:min(30, len(files))], err
	}
	w, err := a.Harness.availableWorkspace(req.WorkspaceID)
	if err != nil {
		return nil, err
	}
	if attachment {
		return chatAttachment(w.Path, req.Path)
	}
	if h := a.Harness; h.taskOf(w.Path) != "" {
		return h.taskPaths(w.Path, req.Path)
	}
	if w.Kind == "folder" {
		dir := filepath.Dir(req.Path + "x")
		root, err := os.OpenRoot(w.Path)
		if err != nil {
			return nil, err
		}
		defer root.Close()
		if err = sidebarPath(root, dir, true); err != nil {
			return nil, err
		}
		entries, err := explorerList(ctx, root, dir)
		if err != nil {
			return nil, err
		}
		matches := []string{}
		for _, e := range entries {
			if strings.HasPrefix(e.Path, req.Path) {
				p := e.Path
				if e.Directory {
					p += "/"
				}
				matches = append(matches, p)
			}
			if len(matches) == 30 {
				break
			}
		}
		return matches, nil
	}
	files, err := agentListFiles(w.Path, req.Path)
	if err != nil {
		return nil, err
	}
	return completePaths(files, req.Path), nil
}

func (h *Harness) taskPaths(folder, prefix string) ([]string, error) {
	var files []string
	entries, err := os.ReadDir(folder)
	if err != nil {
		return nil, err
	}
	names := map[string]string{}
	for _, entry := range entries {
		if path, err := filepath.EvalSymlinks(filepath.Join(folder, entry.Name())); err == nil {
			names[path] = entry.Name()
		}
	}
	for _, w := range h.taskCheckouts(folder) {
		path, err := filepath.EvalSymlinks(w.Path)
		if err != nil || names[path] == "" {
			continue
		}
		name := names[path] + "/"
		if !strings.HasPrefix(prefix, name) {
			if strings.HasPrefix(name, prefix) {
				files = append(files, name)
			}
			if prefix != "" {
				rows, err := agentListFiles(w.Path, prefix)
				if err != nil {
					return nil, err
				}
				for _, row := range rows {
					files = append(files, name+row)
				}
			}
			continue
		}
		rows, err := agentListFiles(w.Path, strings.TrimPrefix(prefix, name))
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			files = append(files, name+row)
		}
	}
	return completePaths(files, prefix), nil
}

func completePaths(files []string, prefix string) []string {
	found := map[string]bool{}
	for _, file := range files {
		found[file] = true
		for i := strings.IndexByte(file, '/'); i >= 0 && i < len(file); {
			if strings.HasPrefix(file[:i+1], prefix) {
				found[file[:i+1]] = true
			}
			next := strings.IndexByte(file[i+1:], '/')
			if next < 0 {
				break
			}
			i += next + 1
		}
		if len(found) >= 30 {
			break
		}
	}
	matches := make([]string, 0, len(found))
	for path := range found {
		matches = append(matches, path)
	}
	sort.Strings(matches)
	return matches[:min(30, len(matches))]
}
