package workspaces

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type RemovalPreview struct {
	Workspace  model.Workspace `json:"workspace"`
	Repository string          `json:"repository"`
	Changes    []string        `json:"changes"`
	Ignored    []string        `json:"ignored"`
	Submodules []string        `json:"submodules"`
	Children   []string        `json:"children"`
	Blockers   []string        `json:"blockers"`
	Ahead      int             `json:"ahead"`
	Behind     int             `json:"behind"`
	Unknown    string          `json:"unknown,omitempty"`

	Fingerprint string `json:"fingerprint,omitempty"`
	Queued      int    `json:"queued,omitempty"`

	ArchiveScript  string `json:"archiveScript,omitempty"`
	ArchiveFile    string `json:"archiveFile,omitempty"`
	ArchiveHash    string `json:"archiveHash,omitempty"`
	ArchiveTrusted bool   `json:"archiveTrusted,omitempty"`
}

var ErrArchiveUntrusted = errors.New("Archive script needs approval")

func InspectRemoval(ctx context.Context, p model.Project, w model.Workspace, git GitCommand) (r RemovalPreview) {
	r.Workspace = w
	r.Repository = p.DisplayName
	if w.Kind != "worktree" || w.IsMain || filepath.Clean(w.Path) == filepath.Clean(p.Path) {
		r.Blockers = append(r.Blockers, "The main workspace cannot be deleted.")
	}
	if w.SetupState == "creating" || w.SetupState == "setup" || w.SetupState == "needs-trust" {
		r.Blockers = append(r.Blockers, "Workspace setup in progress")
	}
	if w.IsPinned {
		r.Blockers = append(r.Blockers, "Pinned")
	}
	if w.IsArchived {
		return
	}
	if hooks, err := EffectiveHooks(p, p.Path, false); err == nil && hooks.Archive != "" {
		r.ArchiveScript = hooks.Archive
		r.ArchiveFile = hooks.File
		r.ArchiveHash = ArchiveHash(hooks.Archive)
		r.ArchiveTrusted = ArchiveTrusted(p, hooks, nil)
	}
	run := func(args ...string) (string, error) { return git(ctx, 30*time.Second, w.Path, args...) }
	common := func(path string) (string, error) {
		raw, err := git(ctx, 30*time.Second, path, "rev-parse", "--path-format=absolute", "--git-common-dir")
		if err != nil {
			return "", err
		}
		return filepath.EvalSymlinks(strings.TrimSpace(raw))
	}
	root, err := run("rev-parse", "--show-toplevel")
	actual, e := filepath.EvalSymlinks(w.Path)
	owner, e1 := common(p.Path)
	tree, e2 := common(w.Path)
	if err != nil || e != nil || actual != filepath.FromSlash(strings.TrimSpace(root)) || e1 != nil || e2 != nil || owner != tree {
		r.Unknown = "Git checkout unavailable or ownership changed"
		return
	}
	branch, err := run("symbolic-ref", "--short", "HEAD")
	if err != nil {
		r.Unknown = "Detached HEAD"
		return
	}
	r.Workspace.Branch = strings.TrimSpace(branch)
	head, err := run("rev-parse", "HEAD")
	if err != nil {
		r.Unknown = err.Error()
		return
	}
	r.Workspace.Head = strings.TrimSpace(head)
	status, err := run("status", "--porcelain=v1", "-z", "--no-renames", "--ignored=matching", "--untracked-files=all")
	if err != nil {
		r.Unknown = err.Error()
		return
	}
	changed := []string{}
	for _, line := range strings.Split(status, "\x00") {
		if len(line) < 4 {
			continue
		}
		if line[:2] == "!!" {
			r.Ignored = append(r.Ignored, line[3:])
		} else {
			r.Changes = append(r.Changes, line[3:])
			changed = append(changed, line)
		}
	}
	modules, err := run("ls-files", "--stage", "-z")
	if err != nil {
		r.Unknown = err.Error()
		return
	}
	r.Fingerprint = changeFingerprint(w.Path, modules, changed)
	for _, line := range strings.Split(modules, "\x00") {
		if strings.HasPrefix(line, "160000 ") {
			_, name, _ := strings.Cut(line, "\t")
			r.Submodules = append(r.Submodules, name)
		}
	}
	base, err := run("rev-parse", "--verify", "@{upstream}")
	if err != nil {
		base = w.BaseRef
		if base == "" {
			base = p.WorktreeBaseRef
		}
		if base == "" {
			base, err = git(ctx, 30*time.Second, p.Path, "rev-parse", "HEAD")
			if err != nil {
				r.Unknown = err.Error()
				return
			}
		}
	}
	counts, err := run("rev-list", "--left-right", "--count", strings.TrimSpace(base)+"...HEAD", "--")
	if err != nil {
		fallback, fallbackErr := git(ctx, 30*time.Second, p.Path, "rev-parse", "HEAD")
		if fallbackErr == nil {
			counts, err = run("rev-list", "--left-right", "--count", strings.TrimSpace(fallback)+"...HEAD", "--")
		}
		if err != nil {
			r.Unknown = err.Error()
			return
		}
	}
	if _, err = fmt.Sscan(counts, &r.Behind, &r.Ahead); err != nil {
		r.Unknown = err.Error()
	}
	return
}

func changeFingerprint(root, index string, changes []string) string {
	digest := sha256.New()
	digest.Write([]byte(index))
	budget := int64(64 << 20)
	for _, change := range changes {
		fmt.Fprintf(digest, "\x00%s\x00", change)
		path := filepath.Join(root, filepath.FromSlash(change[3:]))
		info, err := os.Lstat(path)
		if err != nil {
			fmt.Fprint(digest, "missing")
			continue
		}
		fmt.Fprintf(digest, "%s %d ", info.Mode(), info.Size())
		if info.Mode()&os.ModeSymlink != 0 {
			target, _ := os.Readlink(path)
			fmt.Fprint(digest, target)
			continue
		}
		if !info.Mode().IsRegular() || info.Size() > budget {
			fmt.Fprint(digest, info.ModTime().UnixNano())
			continue
		}
		budget -= info.Size()
		file, err := os.Open(path)
		if err != nil {
			fmt.Fprint(digest, info.ModTime().UnixNano())
			continue
		}
		if _, err = io.Copy(digest, file); err != nil {
			fmt.Fprint(digest, info.ModTime().UnixNano())
		}
		file.Close()
	}
	return fmt.Sprintf("%x", digest.Sum(nil))
}

func RunArchiveHook(ctx context.Context, p model.Project, w model.Workspace, approved []string) (approvedHash string, err error) {
	hooks, err := EffectiveHooks(p, p.Path, false)
	if err != nil {
		return "", err
	}
	if hooks.Archive == "" {
		return "", nil
	}
	if !ArchiveTrusted(p, hooks, nil) {
		if !ArchiveTrusted(p, hooks, approved) {
			return "", ErrArchiveUntrusted
		}
		approvedHash = ArchiveHash(hooks.Archive)
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	binary, args, err := archiveCommand(BashScript(hooks.Archive))
	if err != nil {
		return approvedHash, err
	}
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Dir = w.Path
	cmd.Env = append(os.Environ(), SetupEnvironment(p, w)...)
	cmd.WaitDelay = time.Second
	if out, err := cmd.CombinedOutput(); err != nil {
		return approvedHash, fmt.Errorf("Archive script failed: %w %s", err, strings.TrimSpace(string(out)))
	}
	return approvedHash, nil
}

func ForgetWorktree(ctx context.Context, repo, path string, force bool, git GitCommand) error {
	list, err := git(ctx, 30*time.Second, repo, "worktree", "list", "--porcelain", "-z")
	if err != nil {
		return err
	}
	if !slices.Contains(strings.Split(list, "\x00"), "worktree "+filepath.ToSlash(path)) {
		return nil
	}
	args := []string{"worktree", "remove"}
	if force {
		args = append(args, "--force", "--force")
	}
	_, err = git(ctx, 30*time.Second, repo, append(args, "--", path)...)
	return err
}

func RemoveTree(ctx context.Context, p model.Project, w model.Workspace, force bool, git GitCommand) error {
	if w.Kind != "worktree" || w.IsMain || filepath.Clean(w.Path) == filepath.Clean(p.Path) {
		return errors.New("The main workspace cannot be deleted.")
	}
	if _, statErr := os.Lstat(w.Path); os.IsNotExist(statErr) {
		return ForgetWorktree(ctx, p.Path, w.Path, force, git)
	}
	args := []string{"worktree", "remove"}
	if force {
		args = append(args, "--force", "--force")
	}
	_, err := git(ctx, 2*time.Minute, p.Path, append(args, "--", w.Path)...)
	return err
}
