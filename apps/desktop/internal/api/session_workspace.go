package api

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

func (h *Harness) originalSessionWorkspace(cwd string) (model.Workspace, error) {
	var zero model.Workspace
	if !filepath.IsAbs(cwd) {
		return zero, errors.New("The session did not record an absolute working directory")
	}
	cwd, err := filepath.EvalSymlinks(cwd)
	if err != nil {
		return zero, err
	}
	if info, err := os.Stat(cwd); err != nil || !info.IsDir() {
		return zero, errors.New("The original session directory is unavailable")
	}
	h.catalogMu.Lock()
	defer h.catalogMu.Unlock()
	projectPath, checkout, kind := cwd, cwd, "folder"
	var entry catalogCheckout
	if root, err := Root(cwd); err == nil {
		kind, checkout, projectPath = "git", root, root
		catalog, err := gitCatalog(root)
		if err != nil {
			return zero, err
		}
		var found bool
		entry, found = catalog[root]
		if !found || entry.prunable {
			return zero, errors.New("The original Git checkout is unavailable")
		}
		for path, c := range catalog {
			if c.primary && !c.bare && !c.prunable {
				if info, err := os.Stat(path); err == nil && info.IsDir() {
					projectPath = path
				}
				break
			}
		}
	}
	all, err := h.db.Workspaces("")
	if err != nil {
		return zero, err
	}
	for _, w := range all {
		if w.Path == checkout {
			return w, nil
		}
	}
	now := time.Now().UTC()
	p, err := h.db.ProjectAtPath(projectPath)
	if errors.Is(err, sql.ErrNoRows) {
		addErr := h.db.AddProject(workspaces.Project(projectPath, kind, now))
		p, err = h.db.ProjectAtPath(projectPath)
		if err != nil && addErr != nil {
			return zero, addErr
		}
	}
	if err != nil {
		return zero, err
	}
	if projectPath == checkout {
		return h.db.WorkspaceAtPath(checkout)
	}
	displayName := entry.branch
	if displayName == "" {
		displayName = filepath.Base(checkout)
	}
	w := workspaces.Checkout(p, model.Thread{Worktree: checkout, Branch: entry.branch, Title: displayName, CreatedAt: now, UpdatedAt: now})
	if !w.IsMain {
		w.Head, w.PreserveBranchOnDelete, w.CreationSource = entry.head, true, "existing"
		if err := h.db.InsertWorkspace(w); err != nil {
			if existing, getErr := h.db.Workspace(w.ID); getErr == nil {
				return existing, nil
			}
			return zero, err
		}
	}
	return h.db.Workspace(w.ID)
}
