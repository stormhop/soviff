package workspaces

import (
	"context"
	"errors"

	"path/filepath"
	"strings"

	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

type GitCommand func(context.Context, time.Duration, string, ...string) (string, error)

func AddWorktree(ctx context.Context, p model.Project, w model.Workspace, git GitCommand) (string, error) {
	run := func(args ...string) (string, error) {
		out, err := git(ctx, 2*time.Minute, p.Path, args...)
		return strings.TrimSpace(out), err
	}
	base := w.BaseRef
	if base == "" {
		base = p.WorktreeBaseRef
	}
	current, err := run("branch", "--show-current")
	if err != nil {
		return "", err
	}
	if base == "" {
		if remote, err := run("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"); err == nil {
			base = strings.TrimPrefix(remote, "origin/")
			if _, err := run("show-ref", "--verify", "--quiet", "refs/heads/"+base); err != nil {
				base = remote
			}
		} else {
			base = current
		}
	}
	if base == "" {
		base = "HEAD"
	}
	if strings.HasPrefix(base, "-") {
		return "", errors.New("Invalid base ref")
	}
	if !w.PreserveBranchOnDelete && (p.KeepLocalMainUpToDate == nil || *p.KeepLocalMainUpToDate) {
		base, err = refreshBase(base, current, run)
		if err != nil {
			return "", err
		}
	}
	if w.PreserveBranchOnDelete {
		base = w.Branch
	}
	head, err := run("rev-parse", "--verify", "--end-of-options", base+"^{commit}")
	if err != nil {
		return "", err
	}
	args := []string{"worktree", "add"}
	if len(w.SparseDirectories) > 0 {
		args = append(args, "--no-checkout")
	}
	if !w.PreserveBranchOnDelete {
		args = append(args, "-b", w.Branch)
	}
	ref := head
	if w.PreserveBranchOnDelete {
		ref = w.Branch
	}
	_, err = run(append(args, "--", w.Path, ref)...)
	if err != nil {
		return "", err
	}
	return head, nil
}
func ConfigureSparse(ctx context.Context, w model.Workspace, git GitCommand) error {
	if _, err := git(ctx, time.Minute, w.Path, append([]string{"sparse-checkout", "set", "--"}, w.SparseDirectories...)...); err != nil {
		return err
	}
	_, err := git(ctx, time.Minute, w.Path, "checkout")
	return err
}
func SetupEnvironment(p model.Project, w model.Workspace) []string {
	return []string{"HUNKLO_ROOT_PATH=" + p.Path, "HUNKLO_WORKTREE_PATH=" + w.Path, "HUNKLO_WORKSPACE_NAME=" + filepath.Base(w.Path), "ORCA_ROOT_PATH=" + p.Path, "ORCA_WORKTREE_PATH=" + w.Path, "ORCA_WORKSPACE_NAME=" + filepath.Base(w.Path), "CONDUCTOR_ROOT_PATH=" + p.Path, "GHOSTX_ROOT_PATH=" + p.Path, "CONDUCTOR_WORKSPACE_PATH=" + w.Path, "CONDUCTOR_WORKSPACE_NAME=" + filepath.Base(w.Path)}
}
func refreshBase(base, current string, run func(...string) (string, error)) (string, error) {
	remote, remoteBranch, isRemote := strings.Cut(base, "/")
	if isRemote {
		_, err := run("show-ref", "--verify", "--quiet", "refs/remotes/"+base)
		isRemote = err == nil
	}
	if !isRemote {
		if _, err := run("show-ref", "--verify", "--quiet", "refs/heads/"+base); err != nil {
			return base, nil
		}
		remote, _ = run("config", "--get", "branch."+base+".remote")
		remoteBranch = base
		if remote == "" {
			remote = "origin"
			if _, err := run("show-ref", "--verify", "--quiet", "refs/remotes/"+remote+"/"+base); err != nil {
				return base, nil
			}
		} else if upstream, err := run("config", "--get", "branch."+base+".merge"); err == nil && strings.HasPrefix(upstream, "refs/heads/") {
			remoteBranch = strings.TrimPrefix(upstream, "refs/heads/")
		}
	}
	if _, err := run("remote", "get-url", remote); err != nil {
		return base, nil
	}
	if _, err := run("fetch", "--", remote, "refs/heads/"+remoteBranch); err != nil {
		return base, nil
	}
	fetched, err := run("rev-parse", "FETCH_HEAD^{commit}")
	if err != nil {
		return "", err
	}
	if isRemote {
		return fetched, nil
	}
	if _, err := run("merge-base", "--is-ancestor", fetched, base); err == nil {
		return base, nil
	}
	if base != current {
		return fetched, nil
	}
	status, err := run("status", "--porcelain")
	if err != nil {
		return "", err
	}
	if status != "" {
		return fetched, nil
	}
	if _, err := run("merge-base", "--is-ancestor", base, fetched); err != nil {
		return fetched, nil
	}
	if _, err := run("merge", "--ff-only", fetched); err != nil {
		return "", err
	}
	return base, nil
}
