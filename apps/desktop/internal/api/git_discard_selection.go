package api

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"strings"
)

func discardSelection(ctx context.Context, repo string, r Request) (string, error) {
	if len(r.Paths) == 0 || (r.Action != "preview" && r.Action != "discard") {
		return "", errors.New("Select changes to discard")
	}
	current, err := readCheckout(repo, true)
	if err != nil {
		return "", err
	}
	if err := verifyGitAction(r.GitAction, current, true); err != nil {
		return "", err
	}
	changes, err := Status(Query{Repo: repo, Mode: "unstaged"})
	if err != nil {
		return "", err
	}
	available := make(map[string]File, len(changes.Files))
	for _, f := range changes.Files {
		available[f.Path] = f
	}
	root, err := os.OpenRoot(repo)
	if err != nil {
		return "", err
	}
	defer root.Close()
	digest := sha256.New()
	var tracked, untracked, intended []string
	untrackedHashes := make(map[string]string)
	for _, path := range r.Paths {
		f, ok := available[path]
		if !ok || f.Status == "U" || f.PreviousPath != "" {
			return "", fmt.Errorf("File selection changed: %s", path)
		}
		delete(available, path)
		if err := sidebarPath(root, path, false); err != nil {
			return "", err
		}
		hash, _, _, err := worktreeSourceHash(repo, path)
		if err != nil {
			return "", err
		}
		fmt.Fprintf(digest, "%s\x00%s\x00%s\x00", path, f.Status, hash)
		if f.Status == "?" || f.Status == "A" {
			if f.Status == "A" {
				intended = append(intended, path)
			}
			untracked = append(untracked, path)
			untrackedHashes[path] = hash
		} else {
			tracked = append(tracked, path)
		}
	}
	hash := fmt.Sprintf("%x", digest.Sum(nil))
	if r.Action == "preview" {
		return hash, nil
	}
	if r.Hash != hash {
		return "", errors.New("Files changed. Review the selection again")
	}
	return undoableDiscard(repo, r.Paths, func() error {
		if len(intended) > 0 {
			paths := strings.NewReader(strings.Join(intended, "\x00") + "\x00")
			if _, err := gitCommand(ctx, gitWriteTimeout, repo, paths, nil, "rm", "--cached", "-q", "-f", "--pathspec-from-file=-", "--pathspec-file-nul"); err != nil {
				return err
			}
		}
		return discardFiles(ctx, repo, root, tracked, untracked, untrackedHashes)
	})
}

func discardFiles(ctx context.Context, repo string, root *os.Root, tracked, untracked []string, untrackedHashes map[string]string) error {
	if len(tracked) > 0 {
		paths := strings.NewReader(strings.Join(tracked, "\x00") + "\x00")
		if _, err := gitCommand(ctx, gitWriteTimeout, repo, paths, nil, "restore", "--worktree", "--pathspec-from-file=-", "--pathspec-file-nul"); err != nil {
			return err
		}
	}
	for _, path := range untracked {
		if err := ctx.Err(); err != nil {
			return err
		}
		hash, _, _, err := worktreeSourceHash(repo, path)
		if err == nil && hash != untrackedHashes[path] {
			err = errors.New("file changed since preview")
		}
		if err == nil {
			err = discardUntracked(ctx, root, path)
		}
		if err != nil {
			return fmt.Errorf("Could not discard %s: %w", path, err)
		}
	}
	return nil
}
