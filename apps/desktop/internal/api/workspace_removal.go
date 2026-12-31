package api

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/sync/errgroup"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

func (h *Harness) unsavedWorkspaces() map[string]bool {
	dirty := map[string]bool{}
	h.dirtyEditors.Range(func(_, value any) bool {
		for _, id := range value.([]string) {
			dirty[id] = true
		}
		return true
	})
	return dirty
}

type preservedBranch struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Repository string `json:"repository"`
	Head       string `json:"head"`
	ProjectID  string `json:"-"`
}

type removalPlan struct {
	Rows  []workspaces.RemovalPreview `json:"rows"`
	Token string                      `json:"token"`
}

func (h *Harness) runningTerminals(ctx context.Context) (map[string]bool, error) {
	running := map[string]bool{}
	available, err := pty.DaemonRunning(ctx, h.store.Dir)
	if err != nil || !available {
		return running, err
	}
	var terminals []pty.Info
	if err := h.terminals.Call(ctx, h.store.Dir, "list", pty.Request{}, &terminals); err != nil {
		return nil, err
	}
	for _, terminal := range terminals {
		if !terminal.Exited {
			running[terminal.WorkspaceID] = true
		}
	}
	return running, nil
}

func (h *Harness) removalPlan(ctx context.Context, req Request, all bool) (removalPlan, error) {
	ws, err := h.db.Workspaces("")
	if err != nil {
		return removalPlan{}, err
	}
	projects, err := h.db.Projects()
	if err != nil {
		return removalPlan{}, err
	}
	owners := map[string]model.Project{}
	for _, p := range projects {
		owners[p.ID] = p
	}
	byID := map[string]model.Workspace{}
	for _, w := range ws {
		byID[w.ID] = w
	}
	running, err := h.runningTerminals(ctx)
	if err != nil {
		return removalPlan{}, err
	}
	queued, err := h.db.QueuedByWorkspace()
	if err != nil {
		return removalPlan{}, err
	}
	plan := removalPlan{Rows: []workspaces.RemovalPreview{}}
	visited := map[string]bool{}
	childrenByParent := map[string][]string{}
	for _, child := range ws {
		parent, ok := byID[child.ParentID]
		if ok && parent.ID != child.ID && parent.ProjectID == child.ProjectID {
			childrenByParent[parent.ID] = append(childrenByParent[parent.ID], child.ID)
		}
	}
	dirty := h.unsavedWorkspaces()
	active := map[string]bool{}
	h.mu.Lock()
	for _, path := range h.occupiedCheckouts() {
		active[path] = true
	}
	h.mu.Unlock()
	var add func(model.Workspace)
	add = func(w model.Workspace) {
		if visited[w.ID] {
			return
		}
		visited[w.ID] = true
		children := childrenByParent[w.ID]
		if children == nil {
			children = []string{}
		}
		if req.WithChildren {
			for _, id := range children {
				add(byID[id])
			}
		}
		r := workspaces.RemovalPreview{Workspace: w, Children: children, Queued: queued[w.ID]}
		for _, other := range ws {
			if other.ID != w.ID && !other.IsArchived && strings.HasPrefix(filepath.Clean(other.Path), filepath.Clean(w.Path)+string(os.PathSeparator)) && (all || !visited[other.ID]) {
				r.Blockers = append(r.Blockers, "Nested checkout inside workspace")
				break
			}
		}
		if running[w.ID] {
			r.Blockers = append(r.Blockers, "Running terminal process")
		}
		if dirty[w.ID] {
			r.Blockers = append(r.Blockers, "Unsaved editor buffer")
		}
		if active[w.Path] {
			r.Blockers = append(r.Blockers, "Active agent")
		}
		plan.Rows = append(plan.Rows, r)
	}
	if all {
		for _, w := range ws {
			if w.Kind == "worktree" && !w.IsMain {
				add(w)
			}
		}
	} else {
		if len(req.IDs) == 0 {
			return plan, errors.New("Choose a workspace")
		}
		for _, id := range req.IDs {
			w, ok := byID[id]
			if !ok {
				return plan, errors.New("Workspace no longer exists")
			}
			add(w)
		}
	}
	group, scanCtx := errgroup.WithContext(ctx)
	group.SetLimit(2)
	for i, row := range plan.Rows {
		group.Go(func() error {
			if err := scanCtx.Err(); err != nil {
				return err
			}
			inspected := workspaces.InspectRemoval(scanCtx, owners[row.Workspace.ProjectID], row.Workspace, gitWithContext)
			inspected.Blockers = append(inspected.Blockers, row.Blockers...)
			inspected.Children = row.Children
			inspected.Queued = row.Queued
			plan.Rows[i] = inspected
			return nil
		})
	}
	if err := group.Wait(); err != nil {
		return plan, err
	}
	raw, _ := json.Marshal(plan.Rows)
	plan.Token = fmt.Sprintf("%x", sha256.Sum256(raw))
	return plan, nil
}

func (h *Harness) removalRoute(route string, req Request) (any, error) {
	return h.removalRequest(h.ctx, route, req)
}
func (h *Harness) removalRequest(ctx context.Context, route string, req Request) (any, error) {
	if route == "workspace/opened" {
		now := time.Now().UTC()
		_, err := h.db.UpdateWorkspace(req.ID, func(w *model.Workspace) error { w.LastOpenedAt = &now; return nil })
		return true, err
	}
	if route == "workspace/editor-state" {
		if req.ID == "" {
			return nil, errors.New("Editor window ID is required")
		}
		if len(req.IDs) > 0 {
			h.dirtyEditors.Store(req.ID, req.IDs)
		} else {
			h.dirtyEditors.Delete(req.ID)
		}
		return true, nil
	}
	if route == "workspace/size" {
		w, err := h.db.Workspace(req.ID)
		if err != nil {
			return nil, err
		}
		if w.IsArchived {
			return 0, nil
		}
		return h.workspaceSizes.Measure(ctx, w.Path)
	}
	if route == "workspace/delete/preview" || strings.HasPrefix(route, "workspace/cleanup/") {
		plan, err := h.removalPlan(ctx, req, route != "workspace/delete/preview")
		if route == "workspace/cleanup/preview" {
			days := h.appSettingsLocked().CleanupInactiveDays
			plan.Rows = slices.DeleteFunc(plan.Rows, func(r workspaces.RemovalPreview) bool { return !r.Eligible(days, time.Now()) })
		}
		return plan, err
	}
	h.removalMu.Lock()
	defer h.removalMu.Unlock()
	if route == "workspace/branches/remove-preserved" {
		branch, ok := h.preservedBranches[req.ID]
		if !ok {
			return nil, errors.New("Branch is no longer available for removal")
		}
		p, err := h.db.Project(branch.ProjectID)
		if err != nil {
			return nil, err
		}
		tip, err := git(p.Path, "rev-parse", "--verify", "refs/heads/"+branch.Name)
		if err != nil || strings.TrimSpace(tip) != branch.Head {
			return nil, errors.New("Branch changed since workspace removal")
		}
		if _, err = git(p.Path, "branch", "-D", "--", branch.Name); err != nil {
			return nil, err
		}
		delete(h.preservedBranches, req.ID)
		return true, nil
	}
	if route == "workspace/restore" {
		w, err := h.db.Workspace(req.ID)
		if err != nil {
			return nil, err
		}
		if w.Kind != "worktree" || w.IsMain || !w.IsArchived || w.ArchivedCheckout == nil {
			return nil, errors.New("Choose an archived checkout")
		}
		p, err := h.db.Project(w.ProjectID)
		if err != nil {
			return nil, err
		}
		catalog, err := gitCatalog(p.Path)
		if err != nil {
			return nil, err
		}
		checkout, exists := catalog[w.Path]
		if !exists || checkout.prunable || checkout.branch != w.ArchivedCheckout.Branch {
			if exists && checkout.prunable {
				if err = workspaces.ForgetWorktree(h.ctx, p.Path, w.Path, false, gitWithContext); err != nil {
					return nil, err
				}
			}
			if _, err = git(p.Path, "worktree", "add", "--", w.Path, w.ArchivedCheckout.Branch); err != nil {
				return nil, err
			}
		}
		_, err = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.IsArchived = false; row.ArchivedCheckout = nil; return nil })
		return true, err
	}
	plan, err := h.removalPlan(ctx, req, false)
	if err != nil {
		return nil, err
	}
	if req.LossToken != "" && req.LossToken != plan.Token {
		return nil, errors.New("Workspace changed. Review the deletion preview again.")
	}
	forceDelete := route != "workspace/archive" && req.ForceRemoval
	if !slices.Contains([]string{"", "keep", "take", "drop"}, req.BranchAction) {
		return nil, errors.New("Unknown branch action")
	}
	for _, r := range plan.Rows {
		if len(r.Blockers) > 0 {
			return nil, errors.New(strings.Join(r.Blockers, ", "))
		}
		if r.Unknown != "" && !forceDelete {
			return nil, errors.New(r.Unknown)
		}
		if req.LossToken == "" && (len(r.Changes)+len(r.Ignored)+len(r.Submodules) > 0 || route != "workspace/archive") {
			return nil, errors.New("Review the workspace before removal")
		}
	}
	kept := []string{}
	details := []preservedBranch{}
	for i, r := range plan.Rows {
		branch, err := h.applyRemoval(route, req, r)
		if err != nil {
			if i == 0 {
				return nil, fmt.Errorf("%s: %w", r.Workspace.DisplayName, err)
			}
			remaining := []string{}
			for _, pending := range plan.Rows[i:] {
				remaining = append(remaining, pending.Workspace.ID)
			}
			return map[string]any{"branches": kept, "preserved": details, "remaining": remaining, "failure": fmt.Sprintf("%s: %s", r.Workspace.DisplayName, err)}, nil
		}
		if branch != "" {
			kept = append(kept, branch)
			b := preservedBranch{ID: fmt.Sprintf("%x", sha256.Sum256([]byte(r.Workspace.ProjectID+"\x00"+branch+"\x00"+r.Workspace.Head))), Name: branch, Repository: r.Repository, Head: r.Workspace.Head, ProjectID: r.Workspace.ProjectID}
			if h.preservedBranches == nil {
				h.preservedBranches = map[string]preservedBranch{}
			}
			h.preservedBranches[b.ID] = b
			details = append(details, b)
		}
	}
	if route == "workspace/archive" && req.LossToken == "" {
		return true, nil
	}
	return map[string]any{"branches": kept, "preserved": details}, nil
}

func (h *Harness) applyRemoval(route string, req Request, r workspaces.RemovalPreview) (string, error) {
	w := r.Workspace
	p, err := h.db.Project(w.ProjectID)
	if err != nil {
		return "", err
	}
	if _, busy := h.gitWrites.LoadOrStore(w.Path, true); busy {
		return "", errors.New("A Git operation is already in progress in this checkout")
	}
	defer h.gitWrites.Delete(w.Path)
	archive := route == "workspace/archive"
	if !archive {
		if err := h.releaseLocalCheckout(req, &p, w); err != nil {
			return "", err
		}
	}
	force := req.ForceRemoval || (archive && req.LossToken != "" && len(r.Changes)+len(r.Submodules) > 0)
	if !w.IsArchived {
		if archive && !(req.SkipHook && w.ID == req.ID) {
			approvedHash, hookErr := workspaces.RunArchiveHook(h.ctx, p, w, req.ArchiveHashes)
			if req.TrustArchive && approvedHash != "" {
				if _, err = h.db.UpdateProject(p.ID, func(project *model.Project) error { project.TrustedArchiveHash = approvedHash; return nil }); err != nil {
					return "", err
				}
			}
			if hookErr != nil && !(req.SkipUntrusted && errors.Is(hookErr, workspaces.ErrArchiveUntrusted)) {
				return "", hookErr
			}
		}
		fresh := workspaces.InspectRemoval(h.ctx, p, w, gitWithContext)
		allowUnknownForce := !archive && force && r.Unknown != ""
		if len(fresh.Blockers) > 0 || (!allowUnknownForce && (fresh.Unknown != "" || fresh.Fingerprint != r.Fingerprint || !slices.Equal(fresh.Changes, r.Changes) || !slices.Equal(fresh.Ignored, r.Ignored) || !slices.Equal(fresh.Submodules, r.Submodules) || fresh.Workspace.Branch != w.Branch || fresh.Workspace.Head != w.Head || fresh.Ahead != r.Ahead)) {
			return "", errors.New("Workspace changed. Review the removal preview again.")
		}
		if h.unsavedWorkspaces()[w.ID] {
			return "", errors.New("Unsaved editor buffer")
		}
		var detached []provider.Session
		defer func() {
			for _, session := range detached {
				_ = session.Close()
			}
		}()
		h.mu.Lock()
		for _, path := range h.occupiedCheckouts() {
			if path == w.Path {
				h.mu.Unlock()
				return "", errors.New("Active agent")
			}
		}
		chats, err := h.db.ListThreads(p.Path, true)
		if err != nil {
			h.mu.Unlock()
			return "", err
		}
		for _, chat := range chats.Threads {
			if chat.WorkspaceID == w.ID {
				if session := h.pool.Detach(chat.ID); session != nil {
					detached = append(detached, session)
				}
			}
		}
		h.mu.Unlock()
		record := &model.ArchivedCheckout{Branch: w.Branch, ArchivedAt: time.Now().UTC()}
		if _, err = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error {
			if row.IsPinned || row.IsArchived || row.SetupState != w.SetupState {
				return errors.New("Workspace changed. Review the removal preview again.")
			}
			row.ArchivedCheckout = record
			return nil
		}); err != nil {
			return "", err
		}
		if err = workspaces.RemoveTree(h.ctx, p, w, force, gitWithContext); err != nil {
			_, rollback := h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.ArchivedCheckout = nil; return nil })
			return "", errors.Join(err, rollback)
		}
		if _, err = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error {
			row.IsArchived = true
			row.Branch = w.Branch
			row.Head = w.Head
			return nil
		}); err != nil {
			return "", err
		}
	}
	if archive {
		return "", nil
	}
	if w.ArchivedCheckout != nil {
		w.Branch = w.ArchivedCheckout.Branch
	}
	if req.BranchAction == "take" {
		if err := h.takeOverBranch(p, w); err != nil {
			return "", fmt.Errorf("The worktree is removed, but its branch could not be opened in the main folder: %w", err)
		}
	}
	kept := ""
	if w.Branch != "" {
		tip, tipErr := git(p.Path, "rev-parse", "--verify", "refs/heads/"+w.Branch)
		if tipErr == nil {
			kept = w.Branch
			trimmedTip := strings.TrimSpace(tip)
			if req.BranchAction == "drop" {
				if _, err := git(p.Path, "branch", "-D", "--", w.Branch); err == nil {
					kept = ""
				}
			} else if req.BranchAction == "" && !w.PreserveBranchOnDelete && (w.Head == "" || trimmedTip == w.Head) {
				targets := []string{"HEAD"}
				if w.BaseRef != "" {
					targets = append(targets, w.BaseRef)
				}
				if p.WorktreeBaseRef != "" && p.WorktreeBaseRef != w.BaseRef {
					targets = append(targets, p.WorktreeBaseRef)
				}
				merged := false
				for _, target := range targets {
					if _, err := git(p.Path, "merge-base", "--is-ancestor", "refs/heads/"+w.Branch, target); err == nil {
						merged = true
						break
					}
				}
				if merged {
					if _, err = git(p.Path, "branch", "-d", "--", w.Branch); err == nil {
						kept = ""
					}
				}
			}
		}
	}
	h.mu.Lock()
	deleteChats := h.appSettingsLocked().DeleteWorkspaceChats
	h.mu.Unlock()
	if w.SetupLog != "" {
		_ = os.Remove(w.SetupLog)
	}
	return kept, h.db.RemoveWorkspace(w, deleteChats)
}

func (h *Harness) releaseLocalCheckout(req Request, p *model.Project, w model.Workspace) error {
	take := req.BranchAction == "take"
	if !take && (p.LocalCheckout == nil || p.LocalCheckout.WorkspaceID != w.ID) {
		return nil
	}
	h.mu.Lock()
	for _, path := range h.occupiedCheckouts() {
		if path == p.Path {
			h.mu.Unlock()
			return errors.New("Wait for the agent to finish in the main folder, or stop its run")
		}
	}
	h.mu.Unlock()
	if take {
		return h.checkBranchTakeover(*p, w)
	}
	if err := h.leaveLocalCheckout(*p); err != nil {
		return err
	}
	p.LocalCheckout = nil
	return nil
}

func (h *Harness) scheduledCleanup() {
	defer h.wg.Done()
	timer := time.NewTicker(24 * time.Hour)
	defer timer.Stop()
	for {
		cfg := h.appSettingsLocked()
		if cfg.AutoCleanup {
			plan, err := h.removalPlan(h.ctx, Request{}, true)
			if err == nil {
				for _, r := range plan.Rows {
					if !r.Eligible(cfg.CleanupInactiveDays, time.Now()) {
						continue
					}
					req := Request{IDs: []string{r.Workspace.ID}}
					h.removalMu.Lock()
					fresh, err := h.removalPlan(h.ctx, req, false)
					if err == nil && len(fresh.Rows) == 1 && fresh.Rows[0].Eligible(h.appSettingsLocked().CleanupInactiveDays, time.Now()) && h.appSettingsLocked().AutoCleanup {
						_, _ = h.applyRemoval("workspace/delete", req, fresh.Rows[0])
					}
					h.removalMu.Unlock()
				}
			}
		}
		select {
		case <-h.ctx.Done():
			return
		case <-timer.C:
		}
	}
}
