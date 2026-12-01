package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (h *Harness) createSessionWorktree(ctx context.Context, repo, sessionID string) (string, string, string, error) {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return "", "", "", errors.New("Agent harness is shutting down")
	}
	if _, busy := h.gitWrites.Load(repo); busy {
		h.mu.Unlock()
		return "", "", "", errors.New("Wait for Git to finish before creating an isolated worktree")
	}
	for threadID, workspace := range h.activeWorkspaces {
		if workspace == repo {
			h.mu.Unlock()
			return "", "", "", fmt.Errorf("Wait for thread %s to finish before creating an isolated worktree", threadID)
		}
	}
	if _, busy := h.gitWrites.LoadOrStore(repo, true); busy {
		h.mu.Unlock()
		return "", "", "", errors.New("A Git operation is already in progress in this checkout")
	}
	h.mu.Unlock()
	defer h.gitWrites.Delete(repo)
	base, err := gitWithContext(ctx, 2*time.Minute, repo, "rev-parse", "--verify", "HEAD^{commit}")
	if err != nil {
		return "", "", "", errors.New("Isolated tasks require a repository with an existing commit")
	}
	base = strings.TrimSpace(base)
	repoHash := sha256.Sum256([]byte(repo))
	parent := filepath.Join(h.store.Dir, "worktrees", hex.EncodeToString(repoHash[:12]))
	path := filepath.Join(parent, sessionID)
	prospective, err := resolveProspectivePath(path)
	if err != nil {
		return "", "", "", err
	}
	if err := ensureOutsideRepository(repo, prospective); err != nil {
		return "", "", "", err
	}
	if err := os.MkdirAll(parent, 0700); err != nil {
		return "", "", "", fmt.Errorf("Create task worktree directory: %w", err)
	}
	parent, err = filepath.EvalSymlinks(parent)
	if err != nil {
		return "", "", "", fmt.Errorf("Resolve task worktree directory: %w", err)
	}
	path = filepath.Join(parent, sessionID)
	if err := ensureOutsideRepository(repo, path); err != nil {
		return "", "", "", err
	}
	if _, err := os.Lstat(path); err == nil {
		return "", "", "", errors.New("Task worktree path already exists")
	} else if !os.IsNotExist(err) {
		return "", "", "", err
	}
	branch := "hunklo/task-" + sessionID[:12]
	branches, err := gitWithContext(ctx, 2*time.Minute, repo, "for-each-ref", "--format=%(refname)", "refs/heads/"+branch)
	if err != nil {
		return "", "", "", err
	}
	if strings.TrimSpace(branches) != "" {
		return "", "", "", errors.New("Task branch already exists")
	}
	if _, err := gitWithContext(ctx, 2*time.Minute, repo, "worktree", "add", "-b", branch, path, base); err != nil {
		if cleanupErr := cleanupCreatedWorktree(repo, path, branch, base); cleanupErr != nil {
			return "", "", "", fmt.Errorf("Create task worktree: %v; task files remain at %s: %w", err, path, cleanupErr)
		}
		return "", "", "", fmt.Errorf("Create task worktree: %w", err)
	}
	if err := validateTaskWorktreeContext(ctx, repo, path, branch, base); err != nil {
		if cleanupErr := cleanupCreatedWorktree(repo, path, branch, base); cleanupErr != nil {
			return "", "", "", fmt.Errorf("%v; task files remain at %s: %w", err, path, cleanupErr)
		}
		return "", "", "", err
	}
	return path, branch, base, nil
}

func validateTaskWorktree(repo, path, branch, base string) error {
	return validateTaskWorktreeContext(context.Background(), repo, path, branch, base)
}

func validateTaskWorktreeContext(ctx context.Context, repo, path, branch, base string) error {
	if path == "" || branch == "" || base == "" {
		return errors.New("Task worktree metadata is incomplete")
	}
	if err := ensureOutsideRepository(repo, path); err != nil {
		return err
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return fmt.Errorf("Task worktree is unavailable: %w", err)
	}
	canonicalPath, err := filepath.Abs(path)
	if err != nil || filepath.Clean(canonicalPath) != filepath.Clean(resolved) {
		return errors.New("Task worktree path changed; refusing to run the agent")
	}
	root, err := gitWithContext(ctx, 2*time.Minute, resolved, "rev-parse", "--show-toplevel")
	root = strings.TrimSpace(root)
	if err != nil || root != resolved {
		return errors.New("Task worktree path no longer points to its repository root")
	}
	originalCommon, err := gitWithContext(ctx, 2*time.Minute, repo, "rev-parse", "--git-common-dir")
	if err != nil {
		return fmt.Errorf("Validate source repository: %w", err)
	}
	worktreeCommon, err := gitWithContext(ctx, 2*time.Minute, resolved, "rev-parse", "--git-common-dir")
	if err != nil {
		return fmt.Errorf("Validate task worktree: %w", err)
	}
	originalCommon = resolveGitPath(repo, strings.TrimSpace(originalCommon))
	worktreeCommon = resolveGitPath(resolved, strings.TrimSpace(worktreeCommon))
	if filepath.Clean(originalCommon) != filepath.Clean(worktreeCommon) {
		return errors.New("Task worktree belongs to a different Git repository")
	}
	currentBranch, err := gitWithContext(ctx, 2*time.Minute, resolved, "symbolic-ref", "--quiet", "--short", "HEAD")
	if err != nil || strings.TrimSpace(currentBranch) != branch {
		return errors.New("Task worktree branch changed; refusing to run the agent")
	}
	if _, err := gitWithContext(ctx, 2*time.Minute, resolved, "cat-file", "-e", base+"^{commit}"); err != nil {
		return errors.New("Task base commit is unavailable; refusing to run the agent")
	}
	return nil
}

func ensureOutsideRepository(repo, path string) error {
	repo, err := filepath.Abs(repo)
	if err != nil {
		return err
	}
	path, err = filepath.Abs(path)
	if err != nil {
		return err
	}
	relative, err := filepath.Rel(repo, path)
	if err != nil || relative == "." || filepath.IsAbs(relative) || (relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))) {
		return errors.New("Task worktree must be outside the source repository")
	}
	return nil
}

func resolveProspectivePath(path string) (string, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	missing := []string{}
	for current := path; ; current = filepath.Dir(current) {
		resolved, resolveErr := filepath.EvalSymlinks(current)
		if resolveErr == nil {
			for i := len(missing) - 1; i >= 0; i-- {
				resolved = filepath.Join(resolved, missing[i])
			}
			return filepath.Clean(resolved), nil
		}
		if !os.IsNotExist(resolveErr) {
			return "", resolveErr
		}
		parent := filepath.Dir(current)
		if parent == current {
			return "", errors.New("Could not resolve task worktree location")
		}
		missing = append(missing, filepath.Base(current))
	}
}

func resolveGitPath(repo, path string) string {
	if !filepath.IsAbs(path) {
		path = filepath.Join(repo, path)
	}
	resolved, err := filepath.Abs(path)
	if err != nil {
		return filepath.Clean(path)
	}
	return filepath.Clean(resolved)
}

func cleanupCreatedWorktree(repo, path, branch, base string) error {
	if path == "" || branch == "" || base == "" {
		return nil
	}
	if err := validateTaskWorktree(repo, path, branch, base); err != nil {
		if _, statErr := os.Stat(path); !os.IsNotExist(statErr) {
			return err
		}
		return cleanupUnattachedBranch(repo, path, branch, base)
	}
	status, err := git(path, "status", "--ignored=matching", "--porcelain", "--untracked-files=all")
	if err != nil {
		return err
	}
	if strings.TrimSpace(status) != "" {
		return errors.New("worktree contains changes")
	}
	head, err := git(path, "rev-parse", "HEAD")
	if err != nil {
		return err
	}
	if strings.TrimSpace(head) != base {
		return errors.New("worktree contains a commit created during checkout")
	}
	if _, err := git(repo, "worktree", "remove", path); err != nil {
		return err
	}
	if _, err := git(repo, "update-ref", "-d", "refs/heads/"+branch, base); err != nil {
		return err
	}
	return nil
}

func cleanupUnattachedBranch(repo, path, branch, base string) error {
	worktrees, err := git(repo, "worktree", "list", "--porcelain")
	if err != nil {
		return err
	}
	for _, line := range strings.Split(worktrees, "\n") {
		if strings.HasPrefix(line, "worktree ") && filepath.Clean(strings.TrimPrefix(line, "worktree ")) == filepath.Clean(path) {
			return errors.New("Git still registers the task worktree")
		}
		if strings.HasPrefix(line, "branch ") && strings.TrimPrefix(line, "branch ") == "refs/heads/"+branch {
			return errors.New("Task branch is checked out in another worktree")
		}
	}
	branchCommit, err := git(repo, "rev-parse", "--verify", "refs/heads/"+branch)
	if err != nil {
		return nil
	}
	if strings.TrimSpace(branchCommit) != base {
		return errors.New("Task branch moved after worktree creation failed")
	}
	if _, err := git(repo, "update-ref", "-d", "refs/heads/"+branch, base); err != nil {
		return err
	}
	return nil
}
