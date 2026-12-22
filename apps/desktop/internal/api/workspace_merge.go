package api

import (
	"errors"
	"slices"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type WorkspaceMergePreview struct {
	Branch        string   `json:"branch"`
	TargetBranch  string   `json:"targetBranch"`
	Targets       []string `json:"targets"`
	Head          string   `json:"head"`
	TargetHead    string   `json:"targetHead"`
	CommitsAhead  int      `json:"commitsAhead"`
	DirtyFiles    []string `json:"dirtyFiles"`
	BlockedReason string   `json:"blockedReason"`
}

func (h *Harness) workspaceMergeRepos(id string) (model.Workspace, string, error) {
	workspace, err := h.availableWorkspace(id)
	if err != nil {
		return workspace, "", err
	}
	if workspace.IsMain || workspace.Kind != "worktree" {
		return workspace, "", errors.New("Only a worktree can be merged into another branch")
	}
	project, err := h.db.Project(workspace.ProjectID)
	return workspace, project.Path, err
}

func (h *Harness) PreviewWorkspaceMerge(id, target string) (WorkspaceMergePreview, error) {
	workspace, repo, err := h.workspaceMergeRepos(id)
	if err != nil {
		return WorkspaceMergePreview{}, err
	}
	return previewWorkspaceMerge(workspace, repo, target)
}

func previewWorkspaceMerge(workspace model.Workspace, repo, target string) (WorkspaceMergePreview, error) {
	p := WorkspaceMergePreview{TargetBranch: target, Targets: []string{}, DirtyFiles: []string{}}
	branch, err := git(workspace.Path, "symbolic-ref", "--quiet", "--short", "HEAD")
	if err != nil {
		return p, errors.New("Check out a branch in this workspace before merging")
	}
	p.Branch = strings.TrimSpace(branch)
	branches, err := localBranchNames(repo)
	if err != nil {
		return p, err
	}
	p.Targets = slices.DeleteFunc(branches, func(name string) bool { return name == p.Branch })
	if p.TargetBranch == "" {
		current, _ := git(repo, "symbolic-ref", "--quiet", "--short", "HEAD")
		p.TargetBranch = strings.TrimSpace(current)
	}
	if !slices.Contains(p.Targets, p.TargetBranch) {
		p.BlockedReason = "Choose a target branch"
		return p, nil
	}
	if p.Head, err = branchHead(repo, p.Branch); err != nil {
		return p, err
	}
	if p.TargetHead, err = branchHead(repo, p.TargetBranch); err != nil {
		return p, err
	}
	count, err := git(repo, "rev-list", "--count", p.TargetHead+".."+p.Head)
	if err != nil {
		return p, err
	}
	if p.CommitsAhead, err = strconv.Atoi(strings.TrimSpace(count)); err != nil {
		return p, err
	}
	status, err := git(workspace.Path, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=none")
	if err != nil {
		return p, err
	}
	for _, entry := range strings.Split(status, "\x00") {
		if len(entry) > 3 {
			p.DirtyFiles = append(p.DirtyFiles, entry[3:])
		}
	}
	for _, checkout := range []string{repo, workspace.Path} {
		if err := checkFinishGitOperation(checkout); err != nil {
			p.BlockedReason = err.Error()
			return p, nil
		}
	}
	switch {
	case len(p.DirtyFiles) > 0:
		p.BlockedReason = "Commit or discard the changes in this workspace first"
	case p.CommitsAhead == 0:
		p.BlockedReason = "This branch has no new commits to merge"
	default:
		p.BlockedReason = sourceCheckoutMergeBlock(repo, p.TargetBranch, p.TargetHead)
	}
	return p, nil
}

func (a *API) MergeWorkspace(id, target, head, targetHead string) (WorkspaceMergePreview, error) {
	workspace, repo, err := a.Harness.workspaceMergeRepos(id)
	if err != nil {
		return WorkspaceMergePreview{}, err
	}
	for _, checkout := range []string{repo, workspace.Path} {
		done, err := a.beginGitWrite(checkout)
		if err != nil {
			return WorkspaceMergePreview{}, err
		}
		defer done()
	}
	p, err := previewWorkspaceMerge(workspace, repo, target)
	if err != nil {
		return p, err
	}
	if p.BlockedReason != "" {
		return p, errors.New(p.BlockedReason)
	}
	if p.Head != head || p.TargetHead != targetHead {
		return p, errors.New("The branches changed after the preview. Review the merge again")
	}
	return p, mergeTaskBranch(model.Thread{Repo: repo}, model.FinishCleanup{TargetBranch: p.TargetBranch, ExpectedHead: p.Head, TargetHead: p.TargetHead})
}
