package api

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type localCheckoutPreview struct {
	WorkspaceID string   `json:"workspaceId"`
	ProjectID   string   `json:"projectId"`
	Branch      string   `json:"branch"`
	Commit      string   `json:"commit"`
	Current     string   `json:"current"`
	Changes     []string `json:"changes"`
	Uncommitted int      `json:"uncommitted"`
	Reason      string   `json:"reason,omitempty"`
	head        string
	path        string
	name        string
}

func trackedChanges(repo string) ([]string, error) {
	status, err := git(repo, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=no", "--ignore-submodules=dirty")
	if err != nil {
		return nil, err
	}
	files := []string{}
	for _, entry := range strings.Split(status, "\x00") {
		if len(entry) > 3 {
			files = append(files, entry[3:])
		}
	}
	return files, nil
}

func checkedOutBranch(repo string) string {
	branch, err := git(repo, "symbolic-ref", "--quiet", "--short", "HEAD")
	if err != nil {
		return ""
	}
	return strings.TrimSpace(branch)
}

func changedFilesError(name string, files []string) error {
	shown := files[:min(5, len(files))]
	text := strings.Join(shown, ", ")
	if len(files) > len(shown) {
		text += ", …"
	}
	return withErrorCode("main_folder_changed", fmt.Errorf("%s: commit or discard the changes in the main folder first: %s", name, text))
}

func (h *Harness) previewLocalCheckout(id string) (localCheckoutPreview, error) {
	row := localCheckoutPreview{WorkspaceID: id, Changes: []string{}}
	w, err := h.db.Workspace(id)
	if err != nil {
		return row, err
	}
	p, err := h.db.Project(w.ProjectID)
	if err != nil {
		return row, err
	}
	row.ProjectID, row.path, row.name = p.ID, p.Path, p.DisplayName
	if w.IsMain || w.Kind != "worktree" {
		return row, errors.New("Choose a worktree")
	}
	if _, err := h.availableWorkspace(id); err != nil {
		row.Reason = err.Error()
		return row, nil
	}
	row.Branch = checkedOutBranch(w.Path)
	if row.Branch == "" {
		row.Reason = "Check out a branch in this worktree first"
		return row, nil
	}
	if row.Commit, err = commitRef(w.Path, "HEAD"); err != nil {
		row.Reason = err.Error()
		return row, nil
	}
	if status, err := git(w.Path, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"); err == nil {
		row.Uncommitted = strings.Count(status, "\x00")
	}
	if row.head, err = commitRef(p.Path, "HEAD"); err != nil {
		row.Reason = err.Error()
		return row, nil
	}
	row.Current = checkedOutBranch(p.Path)
	if p.LocalCheckout != nil && row.Current == "" {
		if p.LocalCheckout.WorkspaceID != id {
			row.Reason = "Another worktree is open in the main folder"
			return row, nil
		}
		if row.head != p.LocalCheckout.Commit {
			row.Reason = "The main folder has new commits outside a branch"
			return row, nil
		}
	}
	if err := checkFinishGitOperation(p.Path); err != nil {
		row.Reason = err.Error()
		return row, nil
	}
	if row.Changes, err = trackedChanges(p.Path); err != nil {
		row.Reason = err.Error()
	}
	return row, nil
}

func (h *Harness) previewLocalCheckouts(ids []string) ([]localCheckoutPreview, error) {
	rows := []localCheckoutPreview{}
	for _, id := range ids {
		row, err := h.previewLocalCheckout(id)
		if err != nil {
			return nil, err
		}
		rows = append(rows, row)
	}
	return rows, nil
}

func (a *API) lockCheckouts(paths []string) (func(), error) {
	var release []func()
	done := func() {
		for _, unlock := range release {
			unlock()
		}
	}
	for _, path := range slices.Compact(slices.Sorted(slices.Values(paths))) {
		unlock, err := a.beginGitWrite(path)
		if err != nil {
			done()
			return nil, err
		}
		release = append(release, unlock)
	}
	return done, nil
}

func (a *API) openLocally(ids []string) (any, error) {
	h := a.Harness
	if len(ids) == 0 {
		return nil, errors.New("Choose a worktree")
	}
	rows, err := h.previewLocalCheckouts(ids)
	if err != nil {
		return nil, err
	}
	paths := []string{}
	seen := map[string]bool{}
	for _, row := range rows {
		if seen[row.path] {
			return nil, errors.New("Choose one worktree per project")
		}
		seen[row.path] = true
		paths = append(paths, row.path)
	}
	unlock, err := a.lockCheckouts(paths)
	if err != nil {
		return nil, err
	}
	defer unlock()
	if rows, err = h.previewLocalCheckouts(ids); err != nil {
		return nil, err
	}
	for _, row := range rows {
		if row.Reason != "" {
			return nil, fmt.Errorf("%s: %s", row.name, row.Reason)
		}
		if len(row.Changes) > 0 {
			return nil, changedFilesError(row.name, row.Changes)
		}
	}
	for i, row := range rows {
		if err := h.switchLocally(row); err != nil {
			errs := []error{fmt.Errorf("%s: %w", row.name, err)}
			for _, previous := range rows[:i] {
				if p, e := h.db.Project(previous.ProjectID); e == nil {
					errs = append(errs, h.leaveLocalCheckout(p))
				}
			}
			return nil, errors.Join(errs...)
		}
	}
	return true, nil
}

func (h *Harness) switchLocally(row localCheckoutPreview) error {
	if _, err := gitWithContext(h.ctx, 2*time.Minute, row.path, "switch", "--detach", row.Commit); err != nil {
		return err
	}
	_, err := h.db.UpdateProject(row.ProjectID, func(p *model.Project) error {
		next := &model.LocalCheckout{WorkspaceID: row.WorkspaceID, Branch: row.Branch, Commit: row.Commit, PreviousBranch: row.Current, PreviousHead: row.head}
		if p.LocalCheckout != nil && row.Current == "" {
			next.PreviousBranch, next.PreviousHead = p.LocalCheckout.PreviousBranch, p.LocalCheckout.PreviousHead
		}
		p.LocalCheckout = next
		return nil
	})
	if err != nil {
		return err
	}
	_, _ = h.scanWorkspaces(row.ProjectID, "")
	return nil
}

func (h *Harness) checkLocalReturn(p model.Project) error {
	head, err := commitRef(p.Path, "HEAD")
	if err != nil {
		return err
	}
	if head != p.LocalCheckout.Commit {
		if _, err := git(p.Path, "merge-base", "--is-ancestor", head, p.LocalCheckout.Commit); err != nil {
			return withErrorCode("main_folder_commits", fmt.Errorf("%s: the main folder has new commits outside a branch. Create a branch for them first", p.DisplayName))
		}
	}
	if err := checkFinishGitOperation(p.Path); err != nil {
		return err
	}
	files, err := trackedChanges(p.Path)
	if err != nil {
		return err
	}
	if len(files) > 0 {
		return changedFilesError(p.DisplayName, files)
	}
	return nil
}

func (h *Harness) leaveLocalCheckout(p model.Project) error {
	local := p.LocalCheckout
	if local == nil {
		return nil
	}
	if checkedOutBranch(p.Path) == "" {
		if err := h.checkLocalReturn(p); err != nil {
			return err
		}
		args := []string{"switch", "--detach", local.PreviousHead}
		if local.PreviousBranch != "" {
			if _, err := branchHead(p.Path, local.PreviousBranch); err == nil {
				args = []string{"switch", local.PreviousBranch}
			}
		}
		if _, err := gitWithContext(h.ctx, 2*time.Minute, p.Path, args...); err != nil {
			return err
		}
	}
	if _, err := h.db.UpdateProject(p.ID, func(row *model.Project) error { row.LocalCheckout = nil; return nil }); err != nil {
		return err
	}
	_, _ = h.scanWorkspaces(p.ID, "")
	return nil
}

func (a *API) returnLocally(ids []string) (any, error) {
	h := a.Harness
	projects := []model.Project{}
	paths := []string{}
	for _, id := range ids {
		p, err := h.db.Project(id)
		if err != nil {
			return nil, err
		}
		if p.LocalCheckout != nil {
			projects = append(projects, p)
			paths = append(paths, p.Path)
		}
	}
	unlock, err := a.lockCheckouts(paths)
	if err != nil {
		return nil, err
	}
	defer unlock()
	for _, p := range projects {
		if checkedOutBranch(p.Path) == "" {
			if err := h.checkLocalReturn(p); err != nil {
				return nil, err
			}
		}
	}
	for _, p := range projects {
		if err := h.leaveLocalCheckout(p); err != nil {
			return nil, err
		}
	}
	return true, nil
}

func (a *API) localCheckoutRoute(route string, req Request) (any, error) {
	if a.Harness == nil || a.Harness.db == nil {
		return nil, errors.New("Workspace store is unavailable")
	}
	switch route {
	case "workspace/local/preview":
		return a.Harness.previewLocalCheckouts(req.IDs)
	case "workspace/local/open":
		return a.openLocally(req.IDs)
	}
	return a.returnLocally(req.ProjectIDs)
}

func (h *Harness) checkBranchTakeover(p model.Project, w model.Workspace) error {
	if w.Branch == "" {
		return errors.New("Check out a branch in this worktree first")
	}
	changes, err := git(w.Path, "status", "--porcelain=v1", "--untracked-files=all")
	if err != nil {
		return err
	}
	if strings.TrimSpace(changes) != "" {
		return errors.New("Commit or discard the changes in the worktree first")
	}
	if checkedOutBranch(p.Path) == "" && p.LocalCheckout != nil {
		return h.checkLocalReturn(p)
	}
	if err := checkFinishGitOperation(p.Path); err != nil {
		return err
	}
	files, err := trackedChanges(p.Path)
	if err == nil && len(files) > 0 {
		err = changedFilesError(p.DisplayName, files)
	}
	return err
}

func (h *Harness) takeOverBranch(p model.Project, w model.Workspace) error {
	if _, err := gitWithContext(h.ctx, 2*time.Minute, p.Path, "switch", w.Branch); err != nil {
		return err
	}
	if p.LocalCheckout != nil {
		if _, err := h.db.UpdateProject(p.ID, func(row *model.Project) error { row.LocalCheckout = nil; return nil }); err != nil {
			return err
		}
	}
	rows, err := h.db.Workspaces(p.ID)
	if err != nil {
		return err
	}
	for _, main := range rows {
		if main.IsMain {
			if err := h.db.MoveWorkspaceChats(w, main); err != nil {
				return err
			}
		}
	}
	_, _ = h.scanWorkspaces(p.ID, "")
	return nil
}
