package api

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type indexUndo struct {
	repo, branch, head string
	before, after      string
	intent             []string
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

func intendedPaths(repo string, paths []string) ([]string, error) {
	var intended []string
	for _, path := range paths {
		added, err := intentToAdd(repo, path)
		if err != nil {
			return nil, err
		}
		if added {
			intended = append(intended, path)
		}
	}
	return intended, nil
}

func restoreIntent(repo string, paths []string) error {
	if len(paths) == 0 {
		return nil
	}
	if _, err := git(repo, append([]string{"rm", "--cached", "--ignore-unmatch", "-q", "-f", "--"}, paths...)...); err != nil {
		return err
	}
	_, err := git(repo, append([]string{"add", "--intent-to-add", "--force", "--"}, paths...)...)
	return err
}

func restoreIndexState(repo string, paths []string, entries string, intent []string) error {
	if err := restoreIndexEntries(repo, paths, entries); err != nil {
		return err
	}
	return restoreIntent(repo, intent)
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
	intent, err := intendedPaths(req.Repo, paths)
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
		return nil, errors.Join(err, restoreIndexState(req.Repo, paths, before, intent))
	}
	now := time.Now()
	a.indexUndos.Range(func(key, value any) bool {
		if now.Sub(value.(indexUndo).createdAt) > 24*time.Hour {
			a.indexUndos.Delete(key)
		}
		return true
	})
	a.indexUndos.Store(id, indexUndo{repo: req.Repo, head: version.Head, branch: version.Branch, paths: paths, before: before, after: after, intent: intent, createdAt: now})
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
	for _, path := range undo.intent {
		if _, err = os.Lstat(filepath.Join(repo, path)); err != nil {
			return errors.New("The file changed since staging")
		}
	}
	if err = restoreIndexState(repo, undo.paths, undo.before, undo.intent); err != nil {
		return errors.Join(err, restoreIndexEntries(repo, undo.paths, undo.after))
	}
	a.indexUndos.Delete(id)
	return nil
}
