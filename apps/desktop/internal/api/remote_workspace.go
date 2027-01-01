package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/remote"
	dbstore "github.com/stormhop/soviff/apps/desktop/internal/store"
)

const mobileEditLimit = 256 << 10
const mobilePage = 64 << 10

type mobileChanges struct {
	Version    string   `json:"version"`
	Branch     string   `json:"branch"`
	Head       string   `json:"head"`
	Staged     []File   `json:"staged"`
	Unstaged   []File   `json:"unstaged"`
	Remotes    []string `json:"remotes"`
	Conflicted bool     `json:"conflicted"`
	Hidden     int      `json:"hidden"`
}
type mobileCheckout struct {
	workspace model.Workspace
	root      *os.Root
	state     publishState
	changes   mobileChanges
}

func (a *API) RemoteModels(ctx context.Context, project, agent string) (remote.Catalog, error) {
	return a.Harness.RemoteModels(ctx, project, agent)
}

func (a *API) RemoteProviders(project string) ([]Provider, error) {
	return a.Harness.RemoteProviders(project)
}

func (a *API) mobileRoot(ctx context.Context, project, id string) (*mobileCheckout, error) {
	w, err := a.Harness.availableWorkspace(id)
	if err != nil || project != dbstore.ApplicationScope && (w.ProjectID != project || w.TaskID != "") {
		return nil, errRemoteChanged
	}
	if w.TaskID != "" {
		if _, err = a.Harness.db.Project(w.TaskID); err != nil {
			return nil, errRemoteChanged
		}
	}
	p, err := a.Harness.db.Project(w.ProjectID)
	if err != nil || p.Task != nil {
		return nil, errRemoteChanged
	}
	info, err := os.Lstat(w.Path)
	if err != nil || !info.IsDir() || info.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 {
		return nil, errRemoteChanged
	}
	resolved, err := filepath.EvalSymlinks(w.Path)
	if err != nil {
		return nil, err
	}
	repo, err := RootWithContext(ctx, resolved)
	if err != nil || !sameDirectory(repo, resolved) {
		return nil, errRemoteChanged
	}
	root, err := os.OpenRoot(repo)
	if err != nil {
		return nil, err
	}
	w.Path = repo
	return &mobileCheckout{workspace: w, root: root}, nil
}

func (m *mobileCheckout) checkPath(path string) error {
	if strings.ContainsAny(path, "\\:") || !utf8.ValidString(path) || sidebarPath(m.root, path, false) != nil {
		return errRemoteChanged
	}
	dir := ""
	for _, part := range strings.Split(path, "/") {
		dir = filepath.Join(dir, part)
		info, err := m.root.Lstat(dir)
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil || info.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 {
			return errRemoteChanged
		}
		if info.IsDir() {
			if _, err := m.root.Lstat(filepath.Join(dir, ".git")); !os.IsNotExist(err) {
				return errRemoteChanged
			}
		} else if !info.Mode().IsRegular() {
			return errRemoteChanged
		}
	}
	return nil
}

func (m *mobileCheckout) refresh(ctx context.Context) error {
	w := m.workspace
	input, err := readReviewInputsContext(ctx, w.Path, true)
	if err != nil || !sameDirectory(w.Path, input.root) {
		return errRemoteChanged
	}
	if err = input.stampUntracked(ctx, false); err != nil {
		return err
	}
	state, err := gitPublishStateContext(ctx, input)
	if err != nil {
		return err
	}
	m.state = state
	changes := mobileChanges{Branch: state.Branch, Head: state.Head, Staged: state.Staged, Unstaged: state.Unstaged, Remotes: state.Remotes, Conflicted: state.Conflicted, Hidden: state.HiddenFiles}
	data, err := json.Marshal([]any{w.ID, w.Path, input.version, state.IndexTree, state.RemoteURLs, changes})
	if err != nil {
		return err
	}
	changes.Version = contentHash(data)
	m.changes = changes
	return nil
}

func (m *mobileCheckout) tracked(ctx context.Context, path string) bool {
	if m.checkPath(path) != nil {
		return false
	}
	out, err := gitWithContext(ctx, 10*time.Second, m.workspace.Path, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", path)
	return err == nil && slices.Contains(strings.Split(out, "\x00"), path)
}

func (m *mobileCheckout) file(ctx context.Context, v remote.View) (any, error) {
	if !m.tracked(ctx, v.Path) {
		return nil, errRemoteChanged
	}
	f, err := m.root.OpenFile(v.Path, openReadOnlyNoFollow, 0)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || int64(v.Offset) > info.Size() {
		return nil, errRemoteChanged
	}
	if info.Size() <= mobileEditLimit {
		if v.Offset != 0 {
			return nil, errRemoteChanged
		}
		data, err := readEditorFile(m.root, v.Path)
		if err != nil {
			return nil, err
		}
		if data.Binary {
			return map[string]any{"binary": true, "size": data.Size}, nil
		}
		return map[string]any{"text": data.Content, "hash": data.Hash, "eol": data.EOL, "editable": true, "size": data.Size}, nil
	}
	stamp := contentHash(fmt.Appendf(nil, "%s:%d:%d", v.Path, info.Size(), info.ModTime().UnixNano()))
	if v.Offset > 0 && v.Hash != stamp {
		return nil, errRemoteChanged
	}
	buf := make([]byte, mobilePage)
	n, err := f.ReadAt(buf, int64(v.Offset))
	if err != nil && err != io.EOF {
		return nil, err
	}
	buf = buf[:n]
	if int64(v.Offset+n) < info.Size() {
		for i := 0; i < 3 && !utf8.Valid(buf); i++ {
			buf = buf[:len(buf)-1]
		}
	}
	if !utf8.Valid(buf) || bytes.IndexByte(buf, 0) >= 0 {
		return map[string]any{"binary": true, "size": info.Size()}, nil
	}
	next := v.Offset + len(buf)
	if int64(next) >= info.Size() {
		next = 0
	}
	return map[string]any{"text": string(buf), "hash": stamp, "next": next, "size": info.Size()}, nil
}

func (m *mobileCheckout) preview(mode, path string) (model.Diff, error) {
	files := m.changes.Unstaged
	if mode == "staged" {
		files = m.changes.Staged
	} else if mode != "unstaged" {
		return model.Diff{}, errRemoteChanged
	}
	for _, f := range files {
		if f.Path != path {
			continue
		}
		if f.Submodule || m.checkPath(path) != nil || f.PreviousPath != "" && m.checkPath(f.PreviousPath) != nil {
			return model.Diff{}, errRemoteChanged
		}
		return IndexPreview(Query{Repo: m.workspace.Path, Mode: mode, Path: path})
	}
	return model.Diff{}, errRemoteChanged
}

func (a *API) RemoteView(ctx context.Context, project string, v remote.View) (any, error) {
	m, err := a.mobileRoot(ctx, project, v.Workspace)
	if err != nil {
		return nil, err
	}
	defer m.root.Close()
	if err = m.refresh(ctx); err != nil {
		return nil, err
	}
	if v.Kind == "changes" {
		return m.changes, nil
	}
	if v.Version != m.changes.Version {
		return map[string]bool{"stale": true}, nil
	}
	switch v.Kind {
	case "files":
		paths, err := workspaceFiles(ctx, m.root, false, false, "")
		if err != nil {
			return nil, err
		}
		entries := []string{}
		dir := v.Path
		if dir != "" {
			if m.checkPath(dir) != nil {
				return nil, errRemoteChanged
			}
			dir += "/"
		}
		seen := map[string]bool{}
		for _, name := range paths {
			if !strings.HasPrefix(name, dir) {
				continue
			}
			first, _, folder := strings.Cut(strings.TrimPrefix(name, dir), "/")
			entry := dir + first
			if folder {
				entry += "/"
			}
			if seen[entry] {
				continue
			}
			seen[entry] = true
			if first != "" && m.checkPath(dir+first) == nil {
				entries = append(entries, entry)
			}
		}
		slices.Sort(entries)
		return map[string]any{"files": entries}, nil
	case "file":
		return m.file(ctx, v)
	case "diff":
		diff, err := m.preview(v.Mode, v.Path)
		if err != nil {
			return nil, err
		}
		if v.Offset < 0 || v.Offset > len(diff.Lines) || v.Offset > 0 && diff.Hash != v.Hash {
			return nil, errRemoteChanged
		}
		next := min(v.Offset+160, len(diff.Lines))
		lines := diff.Lines[v.Offset:next]
		if next == len(diff.Lines) {
			next = 0
		}
		comments, err := a.Harness.db.DiffComments(v.Workspace, "diff:"+v.Mode)
		if err != nil {
			return nil, err
		}
		comments = slices.DeleteFunc(comments, func(c dbstore.DiffComment) bool { return c.Path != v.Path || c.Status == "resolved" })
		return map[string]any{"lines": lines, "next": next, "hash": diff.Hash, "binary": diff.Binary, "metadata": diff.Metadata, "comments": comments}, nil
	}
	return nil, errRemoteChanged
}

func (a *API) ExecuteRemote(ctx context.Context, project string, c remote.Command) remote.Result {
	switch c.Action {
	case "save", "note", "stage", "unstage", "commit", "push":
	default:
		return a.Harness.ExecuteRemote(ctx, project, c)
	}
	stale := remote.Result{State: "workspaceChanged"}
	failed := remote.Result{State: "failed"}
	m, err := a.mobileRoot(ctx, project, c.Workspace)
	if err != nil {
		return stale
	}
	defer m.root.Close()
	repo := m.workspace.Path
	if c.Action != "note" {
		release, err := a.beginGitWrite(repo)
		if err != nil {
			return remote.Result{State: "busy"}
		}
		defer release()
	}
	if m.refresh(ctx) != nil || c.Version != m.changes.Version || c.Branch != m.state.Branch || ctx.Err() != nil {
		return stale
	}
	current, err := readCheckoutWithContext(ctx, repo, true)
	if err != nil || current != m.state.checkoutVersion {
		return stale
	}
	if current.Conflicted && c.Action != "note" {
		return remote.Result{State: "conflict"}
	}
	switch c.Action {
	case "save":
		if len(c.Text) > mobileEditLimit || strings.ContainsRune(c.Text, 0) || !m.tracked(ctx, c.Path) {
			return failed
		}
		file, err := readEditorFile(m.root, c.Path)
		if err != nil || file.Binary || file.Size > mobileEditLimit || file.Hash == "" || file.Hash != c.Hash {
			return stale
		}
		if file.EOL == "CRLF" {
			c.Text = strings.ReplaceAll(strings.ReplaceAll(c.Text, "\r\n", "\n"), "\n", "\r\n")
		}
		_, err = a.writeEditorFile(m.root, Request{Query: Query{Path: c.Path}, Content: c.Text, ExpectedHash: c.Hash, ExpectedMtime: file.Mtime})
		if err != nil {
			return stale
		}
	case "note", "stage", "unstage":
		if c.Action == "stage" && c.Mode != "unstaged" || c.Action == "unstage" && c.Mode != "staged" {
			return failed
		}
		diff, e := m.preview(c.Mode, c.Path)
		if e != nil || diff.Binary || diff.Hash == "" || diff.Hash != c.Hash {
			return stale
		}
		if c.Action == "note" {
			if c.Line < 0 || c.Line >= len(diff.Lines) || len(c.Text) > 8192 {
				return failed
			}
			line := diff.Lines[c.Line]
			side, n := "modified", line.New
			if n == 0 {
				side, n = "original", line.Old
			}
			if n <= 0 || line.Kind == model.LineKindHunk || line.Kind == model.LineKindMeta {
				return failed
			}
			err = a.Harness.db.ChangeDiffComment(c.Workspace, "diff:"+c.Mode, "add", dbstore.DiffComment{Path: c.Path, Side: side, Start: n, End: n, Body: c.Text, Anchor: line.Text}, nil)
		} else {
			err = ChangeIndex(Query{Repo: repo, Mode: c.Mode, Path: c.Path}, c.Hash, nil)
			if err != nil {
				return stale
			}
		}
	case "commit":
		if len(m.changes.Staged) == 0 || current.Branch == "" {
			return failed
		}
		_, err = commitStaged(ctx, repo, current, GitAction{Message: c.Text})
	case "push":
		if !slices.Contains(m.changes.Remotes, c.Remote) || len(m.state.RemoteURLs[c.Remote]) != 1 || current.Branch == "" {
			return failed
		}
		_, err = pushBranch(ctx, repo, current, c.Remote, current.Branch, m.state.RemoteURLs[c.Remote])
	}
	if err != nil {
		return failed
	}
	return remote.Result{State: "applied"}
}
