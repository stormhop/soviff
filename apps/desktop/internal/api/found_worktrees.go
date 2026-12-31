package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

func temporaryAgentWorktree(path string) bool {
	return strings.Contains(filepath.ToSlash(path), "/.claude/worktrees/agent-")
}

func (h *Harness) syncFoundWorktrees(projectID string, catalog map[string]catalogCheckout) error {
	known := map[string]bool{}
	rows, err := h.db.Workspaces("")
	if err != nil {
		return err
	}
	for _, w := range rows {
		known[w.Path] = true
	}
	projects, err := h.db.Projects()
	if err != nil {
		return err
	}
	var current []model.FoundWorktree
	for _, p := range projects {
		known[p.Path] = true
		if p.ID == projectID {
			current = p.FoundWorktrees
		}
	}
	removed, err := h.db.HiddenWorkspaces(projectID)
	if err != nil {
		return err
	}
	for _, w := range removed {
		if _, listed := catalog[w.Path]; !listed && directoryUnavailable(w.Path) {
			if err := h.db.RemoveWorkspace(w, false); err != nil {
				return err
			}
		}
	}
	hidden := map[string]bool{}
	for _, w := range current {
		hidden[w.Path] = w.Hidden
	}
	var found []model.FoundWorktree
	for path, c := range catalog {
		if c.primary || c.bare || c.prunable || known[path] || temporaryAgentWorktree(path) || directoryUnavailable(path) {
			continue
		}
		found = append(found, model.FoundWorktree{Path: path, Branch: c.branch, Hidden: hidden[path]})
	}
	slices.SortFunc(found, func(a, b model.FoundWorktree) int { return strings.Compare(a.Path, b.Path) })
	if slices.Equal(found, current) {
		return nil
	}
	_, err = h.db.UpdateProject(projectID, func(p *model.Project) error {
		p.FoundWorktrees = found
		return nil
	})
	return err
}

func (h *Harness) foundWorktreesRoute(ctx context.Context, req Request) ([]model.Workspace, error) {
	added := []model.Workspace{}
	if req.Action == "hide" || req.Action == "review" {
		_, err := h.db.UpdateProject(req.ID, func(p *model.Project) error {
			for i := range p.FoundWorktrees {
				p.FoundWorktrees[i].Hidden = req.Action == "hide"
			}
			return nil
		})
		return added, err
	}
	if req.Action != "show" || len(req.WorktreePaths) == 0 {
		return nil, errors.New("Choose worktrees to show")
	}
	h.catalogMu.Lock()
	defer h.catalogMu.Unlock()
	p, err := h.db.Project(req.ID)
	if err != nil {
		return nil, err
	}
	catalog, err := gitCatalogContext(ctx, p.Path)
	if err != nil {
		return nil, err
	}
	for _, path := range req.WorktreePaths {
		entry, listed := catalog[path]
		if !listed || entry.primary || entry.bare || entry.prunable || directoryUnavailable(path) {
			err = fmt.Errorf("Worktree is no longer available: %s", path)
			break
		}
		if !slices.ContainsFunc(p.FoundWorktrees, func(w model.FoundWorktree) bool { return w.Path == path }) {
			err = errors.New("The worktree list changed. Try again.")
			break
		}
		w, insertErr := h.adoptCheckout(p, path, entry)
		if insertErr != nil {
			err = insertErr
			break
		}
		added = append(added, w)
	}
	return added, errors.Join(err, h.syncFoundWorktrees(p.ID, catalog))
}

func (h *Harness) adoptCheckout(p model.Project, path string, entry catalogCheckout) (model.Workspace, error) {
	hidden, err := h.db.HiddenWorkspaces(p.ID)
	if err != nil {
		return model.Workspace{}, err
	}
	for _, w := range hidden {
		if w.Path == path {
			return h.db.ShowWorkspace(w.ID)
		}
	}
	name := entry.branch
	if name == "" {
		name = filepath.Base(path)
	}
	now := time.Now().UTC()
	w := workspaces.Checkout(p, model.Thread{Worktree: path, Branch: entry.branch, Title: name, CreatedAt: now, UpdatedAt: now})
	w.Head, w.PreserveBranchOnDelete, w.CreationSource = entry.head, true, "existing"
	if err := h.db.InsertWorkspace(w); err != nil {
		if existing, getErr := h.db.Workspace(w.ID); getErr == nil {
			return existing, nil
		}
		return model.Workspace{}, err
	}
	return h.db.Workspace(w.ID)
}

func (h *Harness) hideWorkspaces(ctx context.Context, ids []string) error {
	if len(ids) == 0 {
		return errors.New("Choose a workspace")
	}
	running, err := h.runningTerminals(ctx)
	if err != nil {
		return err
	}
	unsaved := h.unsavedWorkspaces()
	var detached []provider.Session
	defer func() {
		for _, session := range detached {
			_ = session.Close()
		}
	}()
	h.catalogMu.Lock()
	defer h.catalogMu.Unlock()
	h.mu.Lock()
	defer h.mu.Unlock()
	hiding := map[string]bool{}
	for _, id := range ids {
		w, err := h.db.Workspace(id)
		if err != nil {
			return err
		}
		reason := ""
		switch {
		case w.IsMain || w.Kind != "worktree":
			reason = "Only worktrees can be hidden"
		case w.IsArchived || w.ArchivedCheckout != nil || w.SetupState == "creating" || w.SetupState == "setup":
			reason = "Workspace is unavailable"
		case running[w.ID]:
			reason = "Close running terminals before hiding this workspace"
		case unsaved[w.ID]:
			reason = "Save open files before hiding this workspace"
		}
		if _, busy := h.gitWrites.Load(w.Path); busy {
			reason = "Wait for Git to finish before hiding this workspace"
		}
		for _, path := range h.occupiedCheckouts() {
			if path == w.Path {
				reason = "Stop the running agent before hiding this workspace"
			}
		}
		if reason != "" {
			return fmt.Errorf("%s: %s", w.DisplayName, reason)
		}
		hiding[w.ID] = true
	}
	threads, err := h.db.ListThreads("", true)
	if err != nil {
		return err
	}
	if err := h.db.HideWorkspaces(ids); err != nil {
		return err
	}
	for _, thread := range threads.Threads {
		if hiding[thread.WorkspaceID] {
			h.cancelChatRetryLocked(thread.ID)
			if session := h.pool.Detach(thread.ID); session != nil {
				detached = append(detached, session)
			}
		}
	}
	return nil
}

func writeWorktreeStamp(w io.Writer, path string) {
	if info, err := os.Stat(filepath.Join(path, ".git", "worktrees")); err == nil {
		fmt.Fprintf(w, "%s\x00%d\x00", path, info.ModTime().UnixNano())
	}
}
