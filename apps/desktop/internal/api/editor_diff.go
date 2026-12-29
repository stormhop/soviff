package api

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func (a *API) diffQuery(w model.Workspace, entity string) (Query, error) {
	q := Query{Repo: w.Path, Mode: "working"}
	kind, value, _ := strings.Cut(strings.TrimPrefix(entity, "diff:"), ":")
	switch kind {
	case "working", "all":
		ref := value
		if kind == "working" && !w.IsMain {
			ref = w.BaseRef
		}
		if ref != "" && ref != "HEAD" {
			base, err := commitRef(w.Path, ref)
			if err != nil {
				return q, err
			}
			merge, err := git(w.Path, "merge-base", base, "HEAD")
			if err != nil {
				return q, err
			}
			q.Mode = "task"
			q.Base = strings.TrimSpace(merge)
		}
	case "branch":
		q.Mode, q.Base = "branch", value
	case "base":
		base, err := commitRef(w.Path, value)
		if err != nil {
			return q, err
		}
		q.Mode = "task"
		q.Base = base
	case "staged", "unstaged":
		q.Mode = kind
	case "commit":
		q.Mode = kind
		q.Head = value
	case "range":
		q.Mode = "commit"
		var ok bool
		q.Base, q.Head, ok = strings.Cut(value, "..")
		if !ok || q.Base == "" {
			return q, errors.New("Expected base..head")
		}
	case "turn":
		thread, index, ok := strings.Cut(value, ":")
		var i int
		var err error
		legacy := ""
		if ok {
			i, err = strconv.Atoi(index)
			if err != nil || i < 1 {
				return q, errors.New("Invalid turn")
			}
		} else if strings.HasPrefix(entity, "turn:") {
			legacy = value
		} else {
			return q, errors.New("Invalid turn")
		}
		q.Mode = "turn"
		q.Base, q.Head, err = a.Harness.DB().TurnDiffRefs(w.ID, thread, i, legacy)
		return q, err
	default:
		return q, errors.New("Unknown diff source")
	}
	return q, nil
}

func indexDiffObject(ctx context.Context, repo, path string) (string, bool, error) {
	entries, err := gitWithContext(ctx, 8*time.Second, repo, "ls-files", "--stage", "-z", "--", path)
	if err != nil {
		return "", false, err
	}
	var stages [4]struct{ mode, oid string }
	for entry := range strings.SplitSeq(entries, "\x00") {
		meta, name, ok := strings.Cut(entry, "\t")
		if !ok || name != path {
			continue
		}
		fields := strings.Fields(meta)
		if len(fields) != 3 || len(fields[2]) != 1 || fields[2][0] < '0' || fields[2][0] > '3' {
			return "", false, errors.New("Git returned an invalid index entry")
		}
		stage := &stages[fields[2][0]-'0']
		stage.mode, stage.oid = fields[0], fields[1]
	}
	for _, i := range []int{0, 2, 3, 1} {
		if stages[i].oid != "" {
			return stages[i].oid, stages[i].mode == "160000", nil
		}
	}
	return "", false, nil
}

func (a *API) editorDiff(ctx context.Context, w model.Workspace, route string, r Request) (any, error) {
	if route == "diff/prepare" {
		db := a.Harness.DB()
		notes, err := db.DiffComments(w.ID, r.EntityID)
		if err != nil {
			return nil, err
		}
		files, err := a.editorDiff(ctx, w, "diff/files", r)
		if err != nil {
			return nil, err
		}
		previous := map[string]string{}
		for _, f := range files.([]File) {
			previous[f.Path] = f.PreviousPath
		}
		seen := map[string]bool{}
		for _, n := range notes {
			if seen[n.Path] || n.Status == "resolved" {
				continue
			}
			seen[n.Path] = true
			r.Path = n.Path
			r.Name = previous[n.Path]
			if _, err = a.editorDiff(ctx, w, "diff/section", r); err != nil {
				return nil, err
			}
		}
		return db.DiffComments(w.ID, r.EntityID)
	}
	if route == "diff/comments" {
		if r.Action == "open-workspace" {
			return a.Harness.DB().OpenWorkspaceDiffComments(w.ID)
		}
		return a.Harness.DB().DiffComments(w.ID, r.EntityID)
	}
	if route == "diff/comment" {
		return true, a.Harness.DB().ChangeDiffComment(w.ID, r.EntityID, r.Action, r.Comment, r.IDs)
	}
	originalPath := r.Path
	module, scope, err := submoduleDiffScope(r.EntityID)
	if err != nil {
		return nil, err
	}
	if module != "" {
		w.Path, err = localSubmodule(w.Path, module)
		if err != nil {
			return nil, err
		}
		if route == "diff/section" {
			prefix := module + "/"
			if !strings.HasPrefix(r.Path, prefix) || r.Name != "" && !strings.HasPrefix(r.Name, prefix) {
				return nil, errors.New("File is outside the submodule")
			}
			r.Path = strings.TrimPrefix(r.Path, prefix)
			r.Name = strings.TrimPrefix(r.Name, prefix)
		}
	}
	q, err := a.diffQuery(w, scope)
	if err != nil {
		return nil, err
	}
	args, err := comparison(q)
	if err != nil {
		return nil, err
	}
	if route == "diff/files" {
		files, err := comparisonFilesWithContext(ctx, w.Path, args, q.Mode)
		if module != "" {
			for i := range files {
				files[i].Path = module + "/" + files[i].Path
				if files[i].PreviousPath != "" {
					files[i].PreviousPath = module + "/" + files[i].PreviousPath
				}
			}
		}
		return files, err
	}
	root, err := os.OpenRoot(w.Path)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	oldPath := r.Name
	if oldPath == "" {
		oldPath = r.Path
	}
	for _, p := range []string{oldPath, r.Path} {
		if err = sidebarPath(root, p, false); err != nil {
			return nil, err
		}
	}
	blob := func(rev, path string) (editorFile, error) {
		data, e := gitCommandLimit(ctx, 8*time.Second, w.Path, nil, nil, 64<<20, "cat-file", "blob", rev+":"+path)
		if e != nil && rev == "" {
			oid, link, err := indexDiffObject(ctx, w.Path, path)
			if err != nil {
				return editorFile{}, err
			}
			if oid == "" {
				return decodeEditorFile(nil), nil
			}
			if link {
				return gitlinkContent(oid), nil
			}
			data, e = gitCommandLimit(ctx, 8*time.Second, w.Path, nil, nil, 64<<20, "cat-file", "blob", oid)
		} else if e != nil {
			if oid := gitlinkOID(w.Path, rev, path); oid != "" {
				return gitlinkContent(oid), nil
			}
		}
		if e != nil && (strings.Contains(e.Error(), "does not exist") || strings.Contains(e.Error(), "exists on disk, but not in") || strings.Contains(e.Error(), "not in the index") || strings.Contains(e.Error(), "invalid object name 'HEAD'")) {
			return decodeEditorFile(nil), nil
		}
		if e != nil {
			return editorFile{}, e
		}
		f := decodeEditorFile([]byte(data))
		if f.MimeType == "" {
			f.MimeType = mimeTypeForPath(path)
		}
		if f.ImageType == "" && strings.HasPrefix(f.MimeType, "image/") && f.MimeType != "image/svg+xml" {
			f.ImageType = f.MimeType
		}
		return f, nil
	}
	base, tip := "HEAD", "worktree"
	switch q.Mode {
	case "staged":
		tip = ""
	case "unstaged":
		base = ""
	default:
		base = args[0]
		if len(args) == 2 {
			tip = args[1]
		}
	}
	original, err := blob(base, oldPath)
	if err != nil {
		return nil, err
	}
	var modified editorFile
	if tip == "worktree" {
		modified, err = readEditorFile(root, r.Path)
		if err != nil {
			if oid := gitlinkOID(w.Path, "", r.Path); oid != "" {
				current := oid
				if nested, e := localSubmodule(w.Path, r.Path); e == nil {
					if head, e := commitRef(nested, "HEAD"); e == nil {
						current = head
					}
					if status, e := git(nested, "status", "--porcelain", "--untracked-files=normal"); e == nil && status != "" {
						current += "-dirty"
					}
				} else if _, e := os.Stat(filepath.Join(w.Path, r.Path)); os.IsNotExist(e) {
					current = ""
				}
				modified, err = gitlinkContent(current), nil
			}
		}
		if os.IsNotExist(err) {
			modified, err = decodeEditorFile(nil), nil
		}
	} else {
		modified, err = blob(tip, r.Path)
	}
	if err != nil {
		return nil, err
	}
	if err = a.Harness.DB().ReanchorDiff(w.ID, r.EntityID, originalPath, original.Content, modified.Content); err != nil {
		return nil, err
	}
	return map[string]editorFile{"original": original, "modified": modified}, nil
}
