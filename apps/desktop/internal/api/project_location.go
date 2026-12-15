package api

import (
	"errors"
	"log"
	"path/filepath"
	"slices"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

type projectLocation struct {
	PreviousPath string        `json:"previousPath"`
	Project      model.Project `json:"project"`
}

func (h *Harness) locateProject(id, path string) (projectLocation, error) {
	var result projectLocation
	absolute, err := worktreeDirectory(path)
	if err != nil || absolute == "" {
		return result, errors.New("Choose a project folder")
	}
	next, err := filepath.EvalSymlinks(absolute)
	if err != nil || directoryUnavailable(next) {
		return result, errors.New("Choose an existing folder")
	}

	h.creationMu.Lock()
	defer h.creationMu.Unlock()
	h.removalMu.Lock()
	defer h.removalMu.Unlock()
	h.catalogMu.Lock()
	defer h.catalogMu.Unlock()
	p, err := h.db.Project(id)
	if err != nil {
		return result, err
	}
	if next != p.Path && !directoryUnavailable(p.Path) {
		return result, errors.New("The original project folder is available again")
	}
	if p.Kind == "git" {
		root, err := Root(next)
		if err != nil || root != next {
			return result, errors.New("Choose the root folder of the Git repository")
		}
	}
	var detached []provider.Session
	defer func() {
		for _, session := range detached {
			_ = session.Close()
		}
	}()
	h.mu.Lock()
	defer h.mu.Unlock()
	threads, err := h.db.ListThreads(p.Path, true)
	if err != nil {
		return result, err
	}
	for _, thread := range threads.Threads {
		if h.active[thread.ID] != nil {
			return result, errors.New("Stop active chats before changing the project folder")
		}
	}
	for _, root := range []string{p.Path, next} {
		if _, busy := h.gitWrites.Load(root); busy {
			return result, errors.New("A Git operation is already in progress in this checkout")
		}
	}
	result.PreviousPath = p.Path
	result.Project, err = h.db.RelocateProject(p.ID, p.Path, next)
	if err != nil {
		return result, err
	}
	for _, thread := range threads.Threads {
		if session := h.pool.Detach(thread.ID); session != nil {
			detached = append(detached, session)
		}
		delete(h.numstatKeys, thread.WorkspaceID)
	}
	h.store.relocatePreferences(p.Path, next)
	return result, nil
}

func (s *Store) relocatePreferences(previous, next string) {
	prefs := s.Preferences()
	if prefs.Repo != previous && !slices.Contains(prefs.Recent, previous) {
		return
	}
	if prefs.Repo == previous {
		prefs.Repo = next
	}
	recent := []string{}
	for _, path := range prefs.Recent {
		if path == previous {
			path = next
		}
		if !slices.Contains(recent, path) {
			recent = append(recent, path)
		}
	}
	prefs.Recent = recent
	if err := s.write("preferences.json", prefs); err != nil {
		log.Printf("Could not update recent projects: %v", err)
	}
}
