package api

import (
	"context"
	"errors"
	"strings"
	"time"
)

type indexUndo struct {
	repo, branch, head string
	before, after      string
	paths              []string
	createdAt          time.Time
}

func indexEntries(repo string, paths []string) (string, error) {
	return git(repo, append([]string{"ls-files", "--stage", "-z", "--"}, paths...)...)
}

func restoreIndexEntries(repo string, paths []string, entries string) error {
	var input strings.Builder
	format, err := git(repo, "rev-parse", "--show-object-format")
	if err != nil {
		return err
	}
	length := 40
	if strings.TrimSpace(format) == "sha256" {
		length = 64
	}
	for _, path := range paths {
		input.WriteString("0 " + strings.Repeat("0", length) + "\t" + path + "\x00")
	}
	input.WriteString(entries)
	_, err = gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(input.String()), nil, "update-index", "-z", "--index-info")
	return err
}

func (a *API) updateIndexWithUndo(req Request, version checkoutVersion) (map[string]string, error) {
	preview, file, patch, err := indexPreview(req.Query)
	if err != nil {
		return nil, err
	}
	paths := uniquePaths([]string{file.Path, file.PreviousPath})
	before, err := indexEntries(req.Repo, paths)
	if err != nil {
		return nil, err
	}
	id, err := newID()
	if err != nil {
		return nil, err
	}
	if err = updateReviewedIndex(req.Query, req.Hash, req.HunkIndex, preview, file, patch, req.ExpectedMtime); err != nil {
		return nil, err
	}
	after, err := indexEntries(req.Repo, paths)
	if err != nil {
		return nil, errors.Join(err, restoreIndexEntries(req.Repo, paths, before))
	}
	now := time.Now()
	a.indexUndos.Range(func(key, value any) bool {
		if now.Sub(value.(indexUndo).createdAt) > 24*time.Hour {
			a.indexUndos.Delete(key)
		}
		return true
	})
	a.indexUndos.Store(id, indexUndo{repo: req.Repo, head: version.Head, branch: version.Branch, paths: paths, before: before, after: after, createdAt: now})
	return map[string]string{"undoToken": id, "message": "Index updated"}, nil
}

func (a *API) undoIndex(repo, id string) error {
	value, ok := a.indexUndos.Load(id)
	if !ok {
		return errors.New("Staging undo is no longer available")
	}
	undo := value.(indexUndo)
	current, err := readCheckout(repo, false)
	if err != nil {
		return err
	}
	if repo != undo.repo || current.Head != undo.head || current.Branch != undo.branch {
		return errors.New("The checkout changed since staging")
	}
	entries, err := indexEntries(repo, undo.paths)
	if err != nil {
		return err
	}
	if entries != undo.after {
		return errors.New("The staged content of this file changed")
	}
	if err = restoreIndexEntries(repo, undo.paths, undo.before); err != nil {
		return err
	}
	a.indexUndos.Delete(id)
	return nil
}
