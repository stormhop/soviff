package api

import (
	"errors"
	"fmt"
	"iter"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"golang.org/x/sync/errgroup"
)

func (h *Harness) occupyCheckoutsLocked(t model.Thread) {
	folder := h.chatDirectory(t)
	h.activeWorkspaces[t.ID] = folder
	members := h.taskCheckouts(folder)
	if len(members) == 0 {
		return
	}
	paths := make([]string, 0, len(members))
	for _, w := range members {
		paths = append(paths, w.Path)
	}
	h.activeCheckouts[t.ID] = paths
}

func (h *Harness) releaseCheckoutsLocked(threadID string) {
	delete(h.activeWorkspaces, threadID)
	delete(h.activeCheckouts, threadID)
}

func (h *Harness) occupiedCheckouts() iter.Seq2[string, string] {
	return func(yield func(string, string) bool) {
		for id, path := range h.activeWorkspaces {
			if !yield(id, path) {
				return
			}
			for _, checkout := range h.activeCheckouts[id] {
				if !yield(id, checkout) {
					return
				}
			}
		}
	}
}

type turnCheckpoint struct {
	Checkpoint
	path string
}

func (h *Harness) captureTurn(thread model.Thread, turnID, phase string) ([]turnCheckpoint, error) {
	folder := threadWorkspace(thread)
	if h.taskOf(folder) == "" {
		checkpoint, err := CreateCheckpoint(folder, thread.ID, turnID, phase)
		return []turnCheckpoint{{checkpoint, folder}}, err
	}
	members := h.taskCheckouts(folder)
	if len(members) == 0 {
		return nil, errors.New("The task has no repositories")
	}
	if phase == "after" {
		before := fmt.Sprintf("refs/soviff/checkpoints/%s/%s-before", thread.ID, turnID)
		members = slices.DeleteFunc(members, func(w model.Workspace) bool {
			_, err := commitRef(w.Path, before)
			return err != nil
		})
	}
	captured := make([]turnCheckpoint, len(members))
	var group errgroup.Group
	group.SetLimit(4)
	for i, w := range members {
		group.Go(func() error {
			checkpoint, err := CreateCheckpoint(w.Path, thread.ID, turnID, phase)
			if err != nil {
				return fmt.Errorf("%s: %w", filepath.Base(w.Path), err)
			}
			checkpoint.ID += "-" + w.ID
			checkpoint.WorkspaceID = w.ID
			captured[i] = turnCheckpoint{checkpoint, w.Path}
			return nil
		})
	}
	if err := group.Wait(); err != nil {
		discardCheckpoints(captured)
		return nil, err
	}
	return captured, nil
}

func discardCheckpoints(captured []turnCheckpoint) {
	for _, checkpoint := range captured {
		if checkpoint.Ref != "" {
			_, _ = git(checkpoint.path, "update-ref", "-d", checkpoint.Ref, checkpoint.Commit)
		}
	}
}

func (h *Harness) saveTurnCheckpoints(captured []turnCheckpoint) error {
	for i, checkpoint := range captured {
		if _, err := h.db.SaveCheckpoint(checkpoint.Checkpoint); err != nil {
			discardCheckpoints(captured[i:])
			return err
		}
	}
	return nil
}

type undoCheckout struct {
	path      string
	target    string
	expected  string
	turns     []model.Turn
	paths     []string
	safety    Checkpoint
	safetyRef string
}

func (c *undoCheckout) protect(threadID string) error {
	safety, _, err := captureCheckpoint(c.path, "")
	if err != nil {
		return err
	}
	ref := fmt.Sprintf("refs/soviff/pre-rewind/%s/%d", threadID, time.Now().UnixNano())
	if _, err := git(c.path, "update-ref", ref, safety.Commit); err != nil {
		return err
	}
	c.safety, c.safetyRef = safety, ref
	return nil
}

func dropSafetySnapshots(checkouts []undoCheckout) {
	for _, checkout := range checkouts {
		if checkout.safetyRef != "" {
			_, _ = git(checkout.path, "update-ref", "-d", checkout.safetyRef, checkout.safety.Commit)
		}
	}
}

func (h *Harness) undoCheckouts(snap ThreadSnapshot, position, last int) ([]undoCheckout, error) {
	folder := threadWorkspace(snap.Thread)
	if h.taskOf(folder) == "" {
		return []undoCheckout{{path: folder, target: snap.Turns[position].CheckpointBefore, expected: snap.Turns[last].CheckpointAfter, turns: snap.Turns}}, nil
	}
	index := map[string]int{}
	for i, turn := range snap.Turns {
		index[turn.ID] = i
	}
	type refs struct{ before, after string }
	recorded := map[string]map[int]refs{}
	covered := map[int]bool{}
	changed := map[string]bool{}
	order := []string{}
	for _, checkpoint := range snap.Checkpoints {
		i, ok := index[checkpoint.TurnID]
		if !ok || i < position || i > last || snap.Turns[i].Status == "reverted" {
			continue
		}
		if recorded[checkpoint.WorkspaceID] == nil {
			recorded[checkpoint.WorkspaceID] = map[int]refs{}
			order = append(order, checkpoint.WorkspaceID)
		}
		row := recorded[checkpoint.WorkspaceID][i]
		if checkpoint.Phase == "before" {
			row.before = checkpoint.Ref
		} else {
			row.after = checkpoint.Ref
			covered[i] = true
			changed[checkpoint.WorkspaceID] = changed[checkpoint.WorkspaceID] || len(checkpoint.Files) > 0
		}
		recorded[checkpoint.WorkspaceID][i] = row
	}
	for i := position; i <= last; i++ {
		if snap.Turns[i].Status != "reverted" && !covered[i] {
			return nil, errors.New("Checkpoint snapshots are incomplete for a turn being reverted")
		}
	}
	var checkouts []undoCheckout
	for _, id := range order {
		w, err := h.availableWorkspace(id)
		if err != nil {
			if changed[id] {
				return nil, errors.New("A worktree changed in these turns is no longer available")
			}
			continue
		}
		checkout := undoCheckout{path: w.Path, turns: slices.Clone(snap.Turns)}
		for i := position; i < len(checkout.turns); i++ {
			row, ok := recorded[id][i]
			if !ok {
				checkout.turns[i].Status = "reverted"
				continue
			}
			checkout.turns[i].CheckpointBefore, checkout.turns[i].CheckpointAfter = row.before, row.after
			if checkout.target == "" {
				checkout.target = row.before
			}
			checkout.expected = row.after
		}
		checkouts = append(checkouts, checkout)
	}
	return checkouts, nil
}

type permissionRoot struct{ path, project string }

func (h *Harness) permissionRoots(t model.Thread) []permissionRoot {
	folder := h.chatDirectory(t)
	roots := []permissionRoot{{folder, t.Repo}}
	for _, w := range h.taskCheckouts(folder) {
		if p, err := h.db.Project(w.ProjectID); err == nil {
			roots = append(roots, permissionRoot{w.Path, p.Path})
		}
	}
	return roots
}

func rulesForRoots(settings model.PermissionSettings, agent string, roots []permissionRoot) []model.PermissionRule {
	var rules []model.PermissionRule
	for _, root := range roots {
		for _, rule := range settings.UserRules(agent, root.project, root.path) {
			if !slices.Contains(rules, rule) {
				rules = append(rules, rule)
			}
		}
	}
	return rules
}

func rootOf(roots []permissionRoot, path string) (permissionRoot, string) {
	if !filepath.IsAbs(path) {
		path = filepath.Join(roots[0].path, path)
	}
	if relative, err := filepath.Rel(roots[0].path, path); err == nil && filepath.IsLocal(relative) {
		first, rest, _ := strings.Cut(filepath.ToSlash(relative), "/")
		if target, err := filepath.EvalSymlinks(filepath.Join(roots[0].path, first)); err == nil {
			path = filepath.Join(target, filepath.FromSlash(rest))
		}
	}
	for _, root := range roots[1:] {
		if pathWithin(path, root.path) {
			return root, path
		}
	}
	return roots[0], path
}

func blockedInRoots(settings model.PermissionSettings, agent string, roots []permissionRoot, command string, paths []string) (model.PermissionRule, bool) {
	all := rulesForRoots(settings, agent, roots)
	if len(roots) == 1 {
		return model.BlockedBy(all, roots[0].path, command, paths)
	}
	if rule, blocked := model.BlockedBy(all, roots[0].path, command, nil); blocked {
		return rule, true
	}
	for _, path := range paths {
		root, absolute := rootOf(roots, path)
		rules := all
		if root != roots[0] {
			rules = settings.UserRules(agent, root.project, root.path)
		}
		if rule, blocked := model.BlockedBy(rules, root.path, "", []string{absolute}); blocked {
			return rule, true
		}
	}
	return model.PermissionRule{}, false
}

func deniedInRoots(settings model.PermissionSettings, agent, tool string, roots []permissionRoot, targets []string) (model.PermissionRule, bool) {
	for _, root := range roots[1:] {
		for _, target := range targets {
			for _, project := range []string{root.path, root.project} {
				if action, rule, ok := settings.Match(agent, tool, strings.Replace(target, root.path, project, 1), project); ok && action == "deny" {
					return rule, true
				}
			}
		}
	}
	return model.PermissionRule{}, false
}

func sessionFolders(roots []permissionRoot) []provider.SessionFolder {
	folders := make([]provider.SessionFolder, 0, len(roots))
	for _, root := range roots[1:] {
		folders = append(folders, provider.SessionFolder{Path: root.path, Project: root.project})
	}
	return folders
}
