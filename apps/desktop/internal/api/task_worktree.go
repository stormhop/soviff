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
	"unicode"
)

var taskTitleTransliteration = map[rune]string{
	'а': "a", 'б': "b", 'в': "v", 'г': "g", 'д': "d", 'е': "e", 'ё': "yo",
	'ж': "zh", 'з': "z", 'и': "i", 'й': "y", 'к': "k", 'л': "l", 'м': "m", 'н': "n",
	'о': "o", 'п': "p", 'р': "r", 'с': "s", 'т': "t", 'у': "u", 'ф': "f", 'х': "kh",
	'ц': "ts", 'ч': "ch", 'ш': "sh", 'щ': "shch", 'ъ': "", 'ы': "y", 'ь': "", 'э': "e",
	'ю': "yu", 'я': "ya",
	'є': "ye", 'і': "i", 'ї': "yi", 'ґ': "g", 'ў': "u",
	'ђ': "dj", 'ј': "j", 'љ': "lj", 'њ': "nj", 'ћ': "c", 'џ': "dz", 'ѓ': "gj", 'ќ': "kj", 'ѕ': "dz",
	'ә': "a", 'ғ': "gh", 'қ': "q", 'ң': "ng", 'ө': "o", 'ұ': "u", 'ү': "u", 'һ': "h",
}

func taskBranchSlug(title string) string {
	const maxLength = 40
	var slug strings.Builder
	separator := false
	for _, char := range title {
		char = unicode.ToLower(char)
		part, known := taskTitleTransliteration[char]
		if char >= 'a' && char <= 'z' || char >= '0' && char <= '9' {
			part = string(char)
		} else if !known {
			separator = slug.Len() > 0
			continue
		}
		if part == "" {
			continue
		}
		if separator {
			slug.WriteByte('-')
			separator = false
		}
		slug.WriteString(part)
		if slug.Len() >= maxLength {
			break
		}
	}
	return strings.TrimSuffix(slug.String()[:min(slug.Len(), maxLength)], "-")
}

type taskWorktree struct {
	path, branch, base, target string
}

func (h *Harness) createSessionWorktree(ctx context.Context, repo, sessionID, title string) (taskWorktree, error) {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return taskWorktree{}, errors.New("Agent harness is shutting down")
	}
	if _, busy := h.gitWrites.Load(repo); busy {
		h.mu.Unlock()
		return taskWorktree{}, errors.New("Wait for Git to finish before creating an isolated worktree")
	}
	for threadID, workspace := range h.activeWorkspaces {
		if workspace == repo {
			h.mu.Unlock()
			return taskWorktree{}, fmt.Errorf("Wait for thread %s to finish before creating an isolated worktree", threadID)
		}
	}
	if _, busy := h.gitWrites.LoadOrStore(repo, true); busy {
		h.mu.Unlock()
		return taskWorktree{}, errors.New("A Git operation is already in progress in this checkout")
	}
	h.mu.Unlock()
	defer h.gitWrites.Delete(repo)
	target, err := gitWithContext(ctx, 2*time.Minute, repo, "branch", "--show-current")
	if err != nil {
		return taskWorktree{}, err
	}
	target = strings.TrimSpace(target)
	revision := "HEAD"
	if target != "" {
		revision = "refs/heads/" + target
	}
	base, err := gitWithContext(ctx, 2*time.Minute, repo, "rev-parse", "--verify", revision+"^{commit}")
	if err != nil {
		return taskWorktree{}, errors.New("Isolated tasks require a repository with an existing commit")
	}
	base = strings.TrimSpace(base)
	repoHash := sha256.Sum256([]byte(repo))
	parent := filepath.Join(h.store.Dir, "worktrees", hex.EncodeToString(repoHash[:12]))
	path := filepath.Join(parent, sessionID)
	prospective, err := resolveProspectivePath(path)
	if err != nil {
		return taskWorktree{}, err
	}
	if err := ensureOutsideRepository(repo, prospective); err != nil {
		return taskWorktree{}, err
	}
	if err := os.MkdirAll(parent, 0700); err != nil {
		return taskWorktree{}, fmt.Errorf("Create task worktree directory: %w", err)
	}
	parent, err = filepath.EvalSymlinks(parent)
	if err != nil {
		return taskWorktree{}, fmt.Errorf("Resolve task worktree directory: %w", err)
	}
	path = filepath.Join(parent, sessionID)
	if err := ensureOutsideRepository(repo, path); err != nil {
		return taskWorktree{}, err
	}
	if _, err := os.Lstat(path); err == nil {
		return taskWorktree{}, errors.New("Task worktree path already exists")
	} else if !os.IsNotExist(err) {
		return taskWorktree{}, err
	}
	branch, err := createTaskBranch(ctx, repo, title, sessionID, base)
	if err != nil {
		return taskWorktree{}, err
	}
	if _, err := gitWithContext(ctx, 2*time.Minute, repo, "worktree", "add", path, branch); err != nil {
		if cleanupErr := cleanupCreatedWorktree(repo, path, branch, base); cleanupErr != nil {
			return taskWorktree{}, fmt.Errorf("Create task worktree: %v; task files remain at %s: %w", err, path, cleanupErr)
		}
		return taskWorktree{}, fmt.Errorf("Create task worktree: %w", err)
	}
	if err := validateTaskWorktreeContext(ctx, repo, path, branch, base); err != nil {
		if cleanupErr := cleanupCreatedWorktree(repo, path, branch, base); cleanupErr != nil {
			return taskWorktree{}, fmt.Errorf("%v; task files remain at %s: %w", err, path, cleanupErr)
		}
		return taskWorktree{}, err
	}
	return taskWorktree{path, branch, base, target}, nil
}

func createTaskBranch(ctx context.Context, repo, title, sessionID, base string) (string, error) {
	slug := taskBranchSlug(title)
	startLength := 4
	if slug == "" {
		slug = "task"
		startLength = 12
	}
	if len(sessionID) < startLength {
		return "", errors.New("Task ID is too short to create a branch")
	}
	worktrees, err := gitWithContext(ctx, 2*time.Minute, repo, "worktree", "list", "--porcelain", "-z")
	if err != nil {
		return "", err
	}
	for idLength := startLength; idLength <= len(sessionID); idLength++ {
		branch := "soviff/" + slug + "-" + sessionID[:idLength]
		ref := "refs/heads/" + branch
		if strings.Contains(worktrees, "\x00branch "+ref+"\x00") {
			continue
		}
		if _, err := gitWithContext(ctx, 2*time.Minute, repo, "check-ref-format", "--branch", branch); err != nil {
			return "", fmt.Errorf("Invalid task branch name: %w", err)
		}
		if _, err := gitWithContext(ctx, 2*time.Minute, repo, "symbolic-ref", "--quiet", ref); err == nil {
			continue
		}
		_, reserveErr := gitWithContext(ctx, 2*time.Minute, repo, "update-ref", "--no-deref", ref, base, "")
		if reserveErr == nil {
			return branch, nil
		}
		branches, err := gitWithContext(ctx, 2*time.Minute, repo, "for-each-ref", "--format=%(refname)", ref)
		if err != nil {
			return "", err
		}
		if strings.TrimSpace(branches) == "" {
			return "", fmt.Errorf("Create task branch: %w", reserveErr)
		}
	}
	return "", errors.New("Could not find an available task branch name")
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
