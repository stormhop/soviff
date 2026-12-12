package api

import (
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func checkpointRevertPaths(repo, targetRef, expectedRef string, turns []model.Turn, start int) ([]string, error) {
	paths := map[string]bool{}
	for i := start; i < len(turns); i++ {
		turn := turns[i]
		if turn.Status == "reverted" {
			continue
		}
		if turn.CheckpointBefore == "" || turn.CheckpointAfter == "" {
			return nil, errors.New("Checkpoint snapshots are incomplete for a turn being reverted")
		}
		before, err := checkpointCommit(repo, turn.CheckpointBefore)
		if err != nil {
			return nil, err
		}
		after, err := checkpointCommit(repo, turn.CheckpointAfter)
		if err != nil {
			return nil, err
		}
		changed, err := turnChanges(repo, before, after)
		if err != nil {
			return nil, err
		}
		for _, file := range changed {
			paths[file.Path] = true
			if file.PreviousPath != "" {
				paths[file.PreviousPath] = true
			}
		}
	}
	result := make([]string, 0, len(paths))
	for path := range paths {
		result = append(result, path)
	}
	target, err := checkpointCommit(repo, targetRef)
	if err != nil {
		return nil, err
	}
	expected, err := checkpointCommit(repo, expectedRef)
	if err != nil {
		return nil, err
	}
	sort.Strings(result)
	if err = validateCheckpointPaths(repo, target, expected, result, turns[start:]); err != nil {
		return nil, err
	}
	return result, nil
}

func validateCheckpointPaths(repo, targetCommit, expectedCommit string, paths []string, turns []model.Turn) error {
	target, err := checkpointVersion(repo, targetCommit)
	if err != nil {
		return err
	}
	currentCheckout, err := readCheckout(repo, true)
	if err != nil {
		return err
	}
	if currentCheckout.Branch != target.Branch {
		return fmt.Errorf("Branch changed from %s to %s", target.Branch, currentCheckout.Branch)
	}
	if currentCheckout.Head != target.Head {
		return fmt.Errorf("HEAD changed to %.7s on %s", currentCheckout.Head, currentCheckout.Branch)
	}
	expected, err := checkpointVersion(repo, expectedCommit)
	if err != nil {
		return err
	}
	if len(paths) == 0 {
		return nil
	}
	for _, path := range paths {
		if err := validateRestorePath(repo, path); err != nil {
			return err
		}
	}
	expectedTree, err := treeName(repo, expectedCommit+"^{tree}")
	if err != nil {
		return err
	}
	current, err := snapshotCommit(repo, "Soviff checkpoint guard")
	if err != nil {
		return err
	}
	currentTree, err := treeName(repo, strings.TrimSpace(current)+"^{tree}")
	if err != nil {
		return err
	}
	changed, err := changedPaths(repo, expectedTree, currentTree)
	if err != nil {
		return err
	}
	staged, err := changedPaths(repo, expected.IndexTree, currentCheckout.IndexTree)
	if err != nil {
		return err
	}
	changed = append(changed, staged...)
	allowed := make(map[string]bool, len(paths))
	for _, path := range paths {
		allowed[path] = true
	}
	for _, path := range changed {
		if allowed[path] {
			return errors.New("A turn file changed after its checkpoint. Refresh before reverting.")
		}
	}
	previous := targetCommit
	for _, turn := range turns {
		if turn.Status == "reverted" {
			continue
		}
		beforeTurn, err := checkpointCommit(repo, turn.CheckpointBefore)
		if err != nil {
			return err
		}
		between, err := turnChanges(repo, previous, beforeTurn)
		if err != nil {
			return err
		}
		for _, file := range between {
			if allowed[file.Path] || allowed[file.PreviousPath] {
				return errors.New("A turn file changed between checkpoints. Refresh before reverting.")
			}
		}
		previous, err = checkpointCommit(repo, turn.CheckpointAfter)
		if err != nil {
			return err
		}
	}
	return nil
}

func restoreCheckpointPaths(repo, targetRef string, paths []string) error {
	if len(paths) == 0 {
		return nil
	}
	commit, err := checkpointCommit(repo, targetRef)
	if err != nil {
		return err
	}
	v, err := checkpointVersion(repo, commit)
	if err != nil {
		return err
	}
	return restoreTurnState(repo, commit, v.IndexTree, paths)
}

func restoreTurnState(repo, worktree, index string, paths []string) error {
	if len(paths) == 0 {
		return nil
	}
	entries, err := git(repo, append([]string{"ls-tree", "-r", "-z", index, "--"}, paths...)...)
	if err != nil {
		return err
	}
	if err = restorePaths(repo, worktree, paths, false); err != nil {
		return err
	}
	return restoreIndexEntries(repo, paths, entries)
}
