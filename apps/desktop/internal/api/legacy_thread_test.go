package api

import (
	"errors"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type legacyThreadFixture struct {
	Repo, Title, Provider, Model string
	Isolated                     bool
	Settings                     model.TurnSettings
}

func (h *Harness) createLegacyTestThread(req legacyThreadFixture) (Thread, error) {
	if h.loadErr != nil {
		return Thread{}, h.loadErr
	}
	if h.db == nil {
		return Thread{}, errors.New("Thread store is unavailable")
	}
	root, err := Root(req.Repo)
	if err != nil {
		return Thread{}, err
	}
	id, err := newID()
	if err != nil {
		return Thread{}, err
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = "New thread"
	}
	t := Thread{
		ID:       id,
		Repo:     root,
		Title:    title,
		Provider: req.Provider,
		Model:    req.Model,
		Status:   model.ThreadIdle,
		Settings: req.Settings,
	}
	if req.Isolated {
		worktree, err := h.createSessionWorktree(h.ctx, root, id, req.Title)
		if err != nil {
			return Thread{}, err
		}
		t.Worktree = worktree.path
		t.Branch = worktree.branch
		t.BaseCommit = worktree.base
		t.TargetBranch = worktree.target
	}
	created, _, err := h.db.CreateThread(t)
	if err != nil && t.Worktree != "" {
		_ = cleanupCreatedWorktree(root, t.Worktree, t.Branch, t.BaseCommit)
	}
	return created, err
}
