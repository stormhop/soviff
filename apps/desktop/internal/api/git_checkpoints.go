package api

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
)

var checkpointPart = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)

func CreateCheckpoint(repo, threadID, turnID, phase string) (Checkpoint, error) {
	root, err := Root(repo)
	if err != nil {
		return Checkpoint{}, err
	}
	if !checkpointPart.MatchString(threadID) || !checkpointPart.MatchString(turnID) || (phase != "before" && phase != "after") {
		return Checkpoint{}, errors.New("Invalid checkpoint identity")
	}
	prefix := fmt.Sprintf("refs/soviff/checkpoints/%s/%s-", threadID, turnID)
	beforeRef := ""
	if phase == "after" {
		beforeRef = prefix + "before"
	}
	cp, comparison, err := captureCheckpoint(root, beforeRef)
	if err != nil {
		return Checkpoint{}, err
	}
	cp.ID = threadID + "-" + turnID + "-" + phase
	cp.ThreadID, cp.TurnID, cp.Phase = threadID, turnID, phase
	cp.Ref = prefix + phase
	if phase == "after" {
		if comparison != nil {
			cp.Files, err = comparisonFiles(root, []string{comparison.Base, comparison.Head}, "turn")
		} else {
			cp.Files, err = turnChanges(root, beforeRef, cp.Commit)
		}
		if err != nil {
			return Checkpoint{}, err
		}
	}
	_, err = git(root, "update-ref", cp.Ref, cp.Commit)
	return cp, err
}

func captureCheckpoint(repo, beforeRef string) (Checkpoint, *turnComparison, error) {
	checkout, err := readCheckout(repo, true)
	if err != nil {
		return Checkpoint{}, nil, err
	}
	if checkout.Conflicted {
		return Checkpoint{}, nil, errors.New("Resolve index conflicts before creating a checkpoint")
	}
	clean, tree, err := snapshotTrees(repo)
	if err != nil {
		return Checkpoint{}, nil, err
	}
	record := checkpointRecord{checkoutVersion: checkout, CleanTree: clean}
	if beforeRef != "" {
		record.Turn, err = switchedTurnComparison(repo, beforeRef, record)
		if err != nil {
			log.Printf("turn comparison after a branch switch failed: %v", err)
		}
	} else if checkout.Head != "" {
		if moves, err := headMoves(repo); err == nil {
			record.HeadMoves = len(moves)
		}
	}
	var parents []string
	if checkout.Head != "" {
		parents = append(parents, checkout.Head)
	}
	indexCommit, err := writeCommit(repo, checkout.IndexTree, parents, "Soviff checkpoint index")
	if err != nil {
		return Checkpoint{}, nil, err
	}
	data, err := json.Marshal(record)
	if err != nil {
		return Checkpoint{}, nil, err
	}
	parents = []string{indexCommit}
	if record.Turn != nil {
		parents = append(parents, record.Turn.Base, record.Turn.Head)
	}
	commit, err := writeCommit(repo, tree, parents, "Soviff checkpoint\n\n"+string(data))
	return Checkpoint{Head: checkout.Head, Branch: checkout.Branch, IndexTree: checkout.IndexTree, Commit: commit, CreatedAt: time.Now().UTC()}, record.Turn, err
}

func checkpointVersion(repo, ref string) (checkoutVersion, error) {
	record, err := readCheckpointRecord(repo, ref)
	return record.checkoutVersion, err
}

func turnChanges(repo, before, after string) ([]File, error) {
	files, err := comparisonFiles(repo, []string{before, after}, "turn")
	if err != nil {
		return nil, err
	}
	old, err := checkpointVersion(repo, before)
	if err != nil {
		return files, nil
	}
	next, err := checkpointVersion(repo, after)
	if err != nil {
		return files, nil
	}
	if old.IndexTree != next.IndexTree {
		staged, err := changedPaths(repo, old.IndexTree, next.IndexTree)
		if err != nil {
			return nil, err
		}
		shown := map[string]bool{}
		for _, f := range files {
			shown[f.Path], shown[f.PreviousPath] = true, true
		}
		for _, path := range staged {
			if !shown[path] {
				files = append(files, File{Path: path, Status: "M"})
			}
		}
	}
	return files, nil
}

func snapshotCommit(repo, message string) (string, error) {
	tree, err := snapshotTree(repo)
	if err != nil {
		return "", err
	}
	return writeCommit(repo, tree, snapshotParents(repo), message)
}

func snapshotParents(repo string) []string {
	head, err := commitRef(repo, "HEAD")
	if err != nil {
		return nil
	}
	return []string{head}
}

func snapshotTree(repo string) (string, error) {
	_, tree, err := snapshotTrees(repo)
	return tree, err
}

func snapshotTrees(repo string) (string, string, error) {
	index, err := os.CreateTemp("", "soviff-index-")
	if err != nil {
		return "", "", err
	}
	indexPath := index.Name()
	if err = index.Close(); err != nil {
		os.Remove(indexPath)
		return "", "", err
	}
	defer os.Remove(indexPath)
	env := []string{"GIT_INDEX_FILE=" + indexPath}
	if _, err = gitWithExtraEnv(repo, env, "read-tree", "--empty"); err != nil {
		return "", "", err
	}
	list, err := git(repo, "ls-files", "-t", "--stage", "-z")
	if err != nil {
		return "", "", err
	}
	var entries, sparse strings.Builder
	for _, row := range strings.Split(list, "\x00") {
		tag, entry, ok := strings.Cut(row, " ")
		if !ok {
			continue
		}
		entries.WriteString(entry)
		entries.WriteByte(0)
		if tag == "S" {
			_, path, ok := strings.Cut(entry, "\t")
			if !ok {
				return "", "", errors.New("Invalid sparse index entry")
			}
			sparse.WriteString(path)
			sparse.WriteByte(0)
		}
	}
	if entries.Len() > 0 {
		if _, err = gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(entries.String()), env, "update-index", "-z", "--index-info"); err != nil {
			return "", "", fmt.Errorf("Initialize checkpoint index: %w", err)
		}
	}
	if sparse.Len() > 0 {
		if _, err = gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(sparse.String()), env, "update-index", "--skip-worktree", "-z", "--stdin"); err != nil {
			return "", "", err
		}
	}
	if _, err = gitWithExtraEnv(repo, env, "add", "-A", "--", "."); err != nil {
		return "", "", err
	}
	clean, err := gitWithExtraEnv(repo, env, "write-tree")
	if err != nil {
		return "", "", err
	}
	if err = recordWorktreeBytes(repo, env); err != nil {
		return "", "", err
	}
	tree, err := gitWithExtraEnv(repo, env, "write-tree")
	return strings.TrimSpace(clean), strings.TrimSpace(tree), err
}

type worktreeEntry struct{ path, mode, oid string }

func recordWorktreeBytes(repo string, env []string) error {
	list, err := gitWithExtraEnv(repo, env, "ls-files", "-t", "--stage", "-z")
	if err != nil {
		return err
	}
	var entries []worktreeEntry
	for _, line := range strings.Split(list, "\x00") {
		meta, path, ok := strings.Cut(line, "\t")
		fields := strings.Fields(meta)
		if !ok || len(fields) != 4 || fields[0] == "S" || (fields[1] != "100644" && fields[1] != "100755") {
			continue
		}
		entries = append(entries, worktreeEntry{path, fields[1], fields[2]})
	}
	return recordRawEntries(repo, env, entries)
}

func recordRawEntries(repo string, env []string, entries []worktreeEntry) error {
	var updates strings.Builder
	for len(entries) > 0 {
		n := 0
		length := 0
		args := []string{"hash-object", "-w", "--no-filters", "--"}
		for n < len(entries) && length < 64000 && n < 1024 {
			args = append(args, entries[n].path)
			length += len(entries[n].path) + 1
			n++
		}
		raw, err := gitWithExtraEnv(repo, env, args...)
		if err != nil {
			return err
		}
		oids := strings.Fields(raw)
		if len(oids) != n {
			return errors.New("Incomplete working tree snapshot")
		}
		for i, oid := range oids {
			entry := entries[i]
			if oid != entry.oid {
				fmt.Fprintf(&updates, "%s %s\t%s\x00", entry.mode, oid, entry.path)
			}
		}
		entries = entries[n:]
	}
	if updates.Len() > 0 {
		_, err := gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(updates.String()), env, "update-index", "-z", "--index-info")
		return err
	}
	return nil
}

func Discard(repo, mode, path string, hunkIndex *int, expectedHash string) (string, error) {
	if mode == "" {
		mode = "working"
	}
	if mode != "staged" && mode != "unstaged" && mode != "working" {
		return "", errors.New("Choose staged or unstaged changes")
	}
	if err := validateRepoPath(path); err != nil {
		return "", err
	}
	query := Query{Repo: repo, Mode: mode, Path: path}
	snapshot, err := Status(query)
	if err != nil {
		return "", err
	}
	var file *File
	for i := range snapshot.Files {
		if snapshot.Files[i].Path == path {
			file = &snapshot.Files[i]
			break
		}
	}
	if file == nil {
		return "", errors.New("File is no longer in this comparison. Refresh the review.")
	}
	query.Repo = snapshot.Repo
	diff, patch, err := readDiffForFile(query, *file)
	if err != nil {
		return "", err
	}
	if expectedHash == "" || diff.Hash != expectedHash {
		return "", errors.New("File changed since the review was loaded. Refresh the review.")
	}
	var selected string
	if hunkIndex != nil {
		hunks := selectableHunks(patch)
		if len(hunks) == 0 {
			return "", errors.New("Hunk discard is unavailable for this file")
		}
		if *hunkIndex < 0 || *hunkIndex >= len(hunks) {
			return "", errors.New("Selected hunk is no longer available")
		}
		selected = selectedHunkPatch(patch, hunks[*hunkIndex])
	}
	root, err := Root(repo)
	if err != nil {
		return "", err
	}
	paths := []string{file.Path}
	if file.PreviousPath != "" {
		paths = append(paths, file.PreviousPath)
	}
	for _, candidate := range paths {
		if err = validateRestorePath(root, candidate); err != nil {
			return "", err
		}
	}
	if mode == "staged" && hunkIndex == nil {
		args := append([]string{"diff", "--name-only", "--"}, paths...)
		unstaged, diffErr := git(root, args...)
		if diffErr != nil {
			return "", diffErr
		}
		untracked, listErr := git(root, append([]string{"ls-files", "--others", "-z", "--"}, paths...)...)
		if listErr != nil {
			return "", listErr
		}
		if untracked != "" {
			return "", errors.New("Discard staged file changes after resolving its unstaged edits")
		}
		if unstaged != "" {
			if file.Status != "M" || len(selectableHunks(patch)) == 0 {
				return "", errors.New("Discard staged file changes after resolving its unstaged edits")
			}
			selected = patch
		}
	}
	reverseIndex := mode == "staged"
	if selected != "" {
		if mode == "staged" {
			if err = checkIndexPatch(root, selected, true); err != nil {
				return "", err
			}
			if err = checkWorktreeReversePatch(root, selected); err != nil {
				return "", errors.New("Staged changes overlap unstaged edits")
			}
		} else if mode == "unstaged" || mode == "working" {
			if mode == "working" {
				reverseIndex = checkIndexPatch(root, selected, true) == nil
				if !reverseIndex && checkIndexPatch(root, selected, false) != nil {
					return "", errors.New("Choose the staged or unstaged comparison for this mixed hunk")
				}
			}
			if err = checkWorktreeReversePatch(root, selected); err != nil {
				return "", err
			}
		}
	}
	return undoableDiscard(root, paths, func() error {
		if selected != "" {
			if reverseIndex {
				if err := applyIndexPatch(root, selected, true); err != nil {
					return err
				}
			}
			return applyWorktreeReversePatch(root, selected)
		}
		if mode == "working" || mode == "staged" {
			return discardToHead(root, paths)
		}
		return discardWorktreeFile(root, paths)
	})
}

func undoableDiscard(repo string, paths []string, discard func() error) (string, error) {
	repo, err := Root(repo)
	if err != nil {
		return "", err
	}
	conflicts, _, err := unmergedPaths(repo)
	if err != nil {
		return "", err
	}
	for _, path := range paths {
		if slices.Contains(conflicts, path) {
			return "", fmt.Errorf("Resolve the conflict in %s before discarding it", path)
		}
	}
	if err = checkRestoreObstacles(repo, paths); err != nil {
		return "", err
	}
	commit, err := discardSnapshotCommit(repo, paths)
	if err != nil {
		return "", err
	}
	token, err := newID()
	if err != nil {
		return "", err
	}
	ref := "refs/soviff/discard/" + fmt.Sprintf("%d-%s", time.Now().UTC().UnixNano(), token)
	if _, err = git(repo, "update-ref", ref, commit); err != nil {
		return "", err
	}
	if err = checkRestoreObstacles(repo, paths); err != nil {
		_, cleanupErr := git(repo, "update-ref", "-d", ref, commit)
		return "", errors.Join(err, cleanupErr)
	}
	if err = discard(); err != nil {
		return "", rollbackDiscard(repo, commit, ref, paths, err)
	}
	finalCommit, err := finalizeDiscardSnapshot(repo, commit, paths)
	if err != nil {
		return "", rollbackDiscard(repo, commit, ref, paths, err)
	}
	if _, err = git(repo, "update-ref", ref, finalCommit, commit); err != nil {
		return "", rollbackDiscard(repo, commit, ref, paths, err)
	}
	return ref, nil
}

func rollbackDiscard(repo, commit, ref string, paths []string, cause error) error {
	if err := restoreDiscardSnapshot(repo, commit, paths); err != nil {
		return errors.Join(cause, fmt.Errorf("Could not restore files. Original content is saved in %s: %w", ref, err))
	}
	_, err := git(repo, "update-ref", "-d", ref, commit)
	return errors.Join(cause, err)
}

func discardToHead(repo string, paths []string) error {
	_, headErr := git(repo, "rev-parse", "--verify", "HEAD")
	for _, path := range paths {
		if headErr == nil {
			if _, err := git(repo, "cat-file", "-e", "HEAD:"+path); err == nil {
				if _, err = git(repo, "restore", "--source=HEAD", "--staged", "--worktree", "--", path); err != nil {
					return err
				}
				continue
			}
		}
		if _, err := git(repo, "rm", "--cached", "--ignore-unmatch", "-f", "--", path); err != nil {
			return err
		}
		if err := removeRepoPath(repo, path); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}

func unmergedPaths(repo string) ([]string, int, error) {
	out, err := git(repo, "ls-files", "--unmerged", "-z")
	if err != nil {
		return nil, 0, err
	}
	var paths []string
	length := 0
	for _, entry := range strings.Split(out, "\x00") {
		meta, path, ok := strings.Cut(entry, "\t")
		fields := strings.Fields(meta)
		if ok && len(fields) == 3 {
			length = len(fields[1])
			paths = append(paths, path)
		}
	}
	return uniquePaths(paths), length, nil
}

func discardIndexTree(repo string) (string, error) {
	conflicts, length, err := unmergedPaths(repo)
	if err != nil {
		return "", err
	}
	if len(conflicts) == 0 {
		return stagedTree(repo)
	}
	name, err := git(repo, "rev-parse", "--path-format=absolute", "--git-path", "index")
	if err != nil {
		return "", err
	}
	data, err := os.ReadFile(strings.TrimSuffix(name, "\n"))
	if err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp("", "soviff-discard-index-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	index := filepath.Join(dir, "index")
	if err = os.WriteFile(index, data, 0600); err != nil {
		return "", err
	}
	env := []string{"GIT_INDEX_FILE=" + index}
	var input strings.Builder
	for _, path := range conflicts {
		input.WriteString("0 " + strings.Repeat("0", length) + "\t" + path + "\x00")
	}
	if _, err = gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(input.String()), env, "update-index", "-z", "--index-info"); err != nil {
		return "", err
	}
	return gitCommand(context.Background(), 15*time.Second, repo, nil, env, "write-tree")
}

func discardSnapshotCommit(repo string, paths []string) (string, error) {
	worktreeCommit, err := snapshotCommit(repo, "Soviff discard working tree")
	if err != nil {
		return "", err
	}
	worktreeTree, err := git(repo, "rev-parse", worktreeCommit+"^{tree}")
	if err != nil {
		return "", err
	}
	indexTree, err := discardIndexTree(repo)
	if err != nil {
		return "", err
	}
	pathsBlob, err := writeBlob(repo, []byte(strings.Join(paths, "\x00")+"\x00"))
	if err != nil {
		return "", err
	}
	owner, err := writeBlob(repo, []byte(repo))
	if err != nil {
		return "", err
	}
	intended, err := intendedPaths(repo, paths)
	if err != nil {
		return "", err
	}
	intent, err := writeBlob(repo, []byte(strings.Join(intended, "\x00")+"\x00"))
	if err != nil {
		return "", err
	}
	entries := []treeEntry{
		{mode: "100644", kind: "blob", oid: owner, name: "checkout"},
		{mode: "100644", kind: "blob", oid: intent, name: "intent"},
		{mode: "040000", kind: "tree", oid: strings.TrimSpace(indexTree), name: "index"},
		{mode: "040000", kind: "tree", oid: strings.TrimSpace(worktreeTree), name: "worktree"},
		{mode: "100644", kind: "blob", oid: pathsBlob, name: "paths"},
	}
	return discardCommit(repo, entries, "Soviff discard undo")
}

type treeEntry struct {
	mode string
	kind string
	oid  string
	name string
}

func writeBlob(repo string, data []byte) (string, error) {
	oid, err := gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(string(data)), nil, "hash-object", "-w", "--stdin")
	return strings.TrimSpace(oid), err
}

func discardCommit(repo string, entries []treeEntry, message string) (string, error) {
	var input strings.Builder
	for _, entry := range entries {
		fmt.Fprintf(&input, "%s %s %s\t%s\n", entry.mode, entry.kind, entry.oid, entry.name)
	}
	tree, err := gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(input.String()), nil, "mktree")
	if err != nil {
		return "", err
	}
	return writeCommit(repo, strings.TrimSpace(tree), nil, message)
}

func diskState(repo string, paths []string) (string, error) {
	var state strings.Builder
	for _, path := range paths {
		fmt.Fprintf(&state, "%s\x00", path)
		name := filepath.Join(repo, path)
		info, err := os.Lstat(name)
		switch {
		case os.IsNotExist(err) || errors.Is(err, syscall.ENOTDIR):
			state.WriteString("missing")
		case err != nil:
			return "", err
		case info.Mode()&os.ModeSymlink != 0:
			target, err := os.Readlink(name)
			if err != nil {
				return "", err
			}
			state.WriteString("link " + target)
		case info.Mode().IsRegular():
			file, err := os.Open(name)
			if err != nil {
				return "", err
			}
			digest := sha256.New()
			_, err = io.Copy(digest, file)
			file.Close()
			if err != nil {
				return "", err
			}
			fmt.Fprintf(&state, "file %v %x", info.Mode()&0100 != 0, digest.Sum(nil))
		default:
			state.WriteString(info.Mode().Type().String())
		}
		state.WriteByte(0)
	}
	return state.String(), nil
}

func finalizeDiscardSnapshot(repo, beforeCommit string, paths []string) (string, error) {
	disk, err := diskState(repo, paths)
	if err != nil {
		return "", err
	}
	diskBlob, err := writeBlob(repo, []byte(disk))
	if err != nil {
		return "", err
	}
	indexTree, err := discardIndexTree(repo)
	if err != nil {
		return "", err
	}
	worktreeCommit, err := snapshotCommit(repo, "Soviff discard result")
	if err != nil {
		return "", err
	}
	worktreeTree, err := git(repo, "rev-parse", strings.TrimSpace(worktreeCommit)+"^{tree}")
	if err != nil {
		return "", err
	}
	beforeTree, err := git(repo, "rev-parse", strings.TrimSpace(beforeCommit)+"^{tree}")
	if err != nil {
		return "", err
	}
	entries := []treeEntry{}
	for _, name := range []string{"index", "worktree", "paths", "checkout", "intent"} {
		entry, entryErr := readTreeEntry(repo, strings.TrimSpace(beforeTree), name)
		if entryErr != nil {
			return "", entryErr
		}
		entries = append(entries, entry)
	}
	entries = append(entries,
		treeEntry{mode: "100644", kind: "blob", oid: diskBlob, name: "after-disk"},
		treeEntry{mode: "040000", kind: "tree", oid: strings.TrimSpace(indexTree), name: "after-index"},
		treeEntry{mode: "040000", kind: "tree", oid: strings.TrimSpace(worktreeTree), name: "after-worktree"},
	)
	return discardCommit(repo, entries, "Soviff discard undo")
}

func readTreeEntry(repo, tree, name string) (treeEntry, error) {
	output, err := git(repo, "ls-tree", tree, "--", name)
	if err != nil {
		return treeEntry{}, err
	}
	meta, entryName, ok := strings.Cut(strings.TrimSpace(output), "\t")
	fields := strings.Fields(meta)
	if !ok || entryName != name || len(fields) != 3 {
		return treeEntry{}, errors.New("Invalid discard undo record")
	}
	return treeEntry{mode: fields[0], kind: fields[1], oid: fields[2], name: name}, nil
}

func restoreDiscardSnapshot(repo, commit string, paths []string) error {
	tree, err := git(repo, "rev-parse", strings.TrimSpace(commit)+"^{tree}")
	if err != nil {
		return err
	}
	worktree, err := treeName(repo, strings.TrimSpace(tree)+":worktree")
	if err != nil {
		return err
	}
	index, err := treeName(repo, strings.TrimSpace(tree)+":index")
	if err != nil {
		return err
	}
	intent, err := recordedIntent(repo, strings.TrimSpace(tree))
	if err != nil {
		return err
	}
	if err = restoreTreePaths(repo, worktree, index, paths); err != nil {
		return err
	}
	return restoreIntent(repo, intent)
}

func recordedIntent(repo, tree string) ([]string, error) {
	output, err := git(repo, "show", tree+":intent")
	if err != nil {
		return nil, errors.New("Invalid undo record")
	}
	return uniquePaths(strings.Split(output, "\x00")), nil
}

func checkIndexPatch(repo, patch string, reverse bool) error {
	args := []string{"-c", "diff.noprefix=false", "-c", "diff.mnemonicprefix=false", "-c", "color.ui=false", "apply", "--cached", "--check", "--recount", "--whitespace=nowarn"}
	if reverse {
		args = append(args, "--reverse")
	}
	args = append(args, "-")
	_, err := gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(patch), nil, args...)
	return err
}

func checkWorktreeReversePatch(repo, patch string) error {
	args := []string{"-c", "diff.noprefix=false", "-c", "diff.mnemonicprefix=false", "-c", "color.ui=false", "apply", "--reverse", "--check", "--recount", "--whitespace=nowarn", "-"}
	_, err := gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(patch), nil, args...)
	return err
}

func applyWorktreeReversePatch(repo, patch string) error {
	args := []string{"-c", "diff.noprefix=false", "-c", "diff.mnemonicprefix=false", "-c", "color.ui=false", "apply", "--reverse", "--recount", "--whitespace=nowarn", "-"}
	_, err := gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(patch), nil, args...)
	return err
}

func intentToAdd(repo, path string) (bool, error) {
	out, err := git(repo, "diff", "--no-ext-diff", "--no-renames", "--name-only", "--diff-filter=A", "-z", "--", path)
	return out == path+"\x00", err
}

func checkRestoreObstacles(repo string, paths []string) error {
	for _, path := range paths {
		for dir := filepath.Dir(path); dir != "."; dir = filepath.Dir(dir) {
			info, err := os.Lstat(filepath.Join(repo, dir))
			if err == nil && !info.IsDir() {
				return fmt.Errorf("Move or delete %s first. It is in the way of the file being restored: %s", dir, path)
			}
			if err != nil && !os.IsNotExist(err) && !errors.Is(err, syscall.ENOTDIR) {
				return err
			}
		}
		info, err := os.Lstat(filepath.Join(repo, path))
		if err != nil || !info.IsDir() || gitlinkOID(repo, "", path) != "" || gitlinkOID(repo, "HEAD", path) != "" {
			continue
		}
		err = filepath.WalkDir(filepath.Join(repo, path), func(_ string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if !entry.IsDir() {
				return fmt.Errorf("Move or delete %s first. It is in the way of the file being restored: %s", path, path)
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	return nil
}

func discardWorktreeFile(repo string, paths []string) error {
	for _, path := range paths {
		added, err := intentToAdd(repo, path)
		if err != nil {
			return err
		}
		if added {
			if _, err = git(repo, "rm", "--cached", "-q", "-f", "--", path); err != nil {
				return err
			}
		}
		if _, err := git(repo, "cat-file", "-e", ":"+path); err == nil {
			if _, err = gitWithTimeout(gitWriteTimeout, repo, "restore", "--worktree", "--", path); err != nil {
				return err
			}
		} else if err = removeRepoPath(repo, path); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}

func UndoDiscard(repo, token string) error {
	root, err := Root(repo)
	if err != nil {
		return err
	}
	name := strings.TrimPrefix(token, "refs/soviff/discard/")
	if !checkpointPart.MatchString(name) {
		return errors.New("Invalid undo token")
	}
	ref := "refs/soviff/discard/" + name
	commit, err := commitRef(root, ref)
	if err != nil {
		return errors.New("Undo record not found")
	}
	tree, err := git(root, "rev-parse", commit+"^{tree}")
	if err != nil {
		return err
	}
	owner, err := git(root, "show", strings.TrimSpace(tree)+":checkout")
	if err != nil || owner != root {
		return errors.New("Undo belongs to another checkout")
	}
	pathsOutput, err := git(root, "show", strings.TrimSpace(tree)+":paths")
	if err != nil {
		return errors.New("Invalid undo record")
	}
	paths := uniquePaths(strings.Split(pathsOutput, "\x00"))
	for _, path := range paths {
		if err = validateRepoPath(path); err != nil {
			return errors.New("Invalid undo record")
		}
	}
	afterWorktree, err := treeName(root, strings.TrimSpace(tree)+":after-worktree")
	if err != nil {
		return errors.New("Invalid undo record")
	}
	afterIndex, err := treeName(root, strings.TrimSpace(tree)+":after-index")
	if err != nil {
		return errors.New("Invalid undo record")
	}
	originalWorktree, err := treeName(root, strings.TrimSpace(tree)+":worktree")
	if err != nil {
		return errors.New("Invalid undo record")
	}
	originalIndex, err := treeName(root, strings.TrimSpace(tree)+":index")
	if err != nil {
		return errors.New("Invalid undo record")
	}
	currentWorktree, err := snapshotCommit(root, "Soviff undo comparison")
	if err != nil {
		return err
	}
	currentWorktreeTree, err := treeName(root, strings.TrimSpace(currentWorktree)+"^{tree}")
	if err != nil {
		return err
	}
	currentIndex, err := discardIndexTree(root)
	if err != nil {
		return err
	}
	worktreePaths, err := changedPaths(root, afterWorktree, currentWorktreeTree)
	if err != nil {
		return err
	}
	indexPaths, err := changedPaths(root, afterIndex, strings.TrimSpace(currentIndex))
	if err != nil {
		return err
	}
	allowed := make(map[string]bool, len(paths))
	for _, path := range paths {
		allowed[path] = true
	}
	for _, changed := range append(worktreePaths, indexPaths...) {
		if allowed[changed] {
			return errors.New("File changed after discard. Refresh before undoing.")
		}
	}
	intent, err := recordedIntent(root, strings.TrimSpace(tree))
	if err != nil {
		return err
	}
	recorded, err := git(root, "show", strings.TrimSpace(tree)+":after-disk")
	if err != nil {
		return errors.New("Invalid undo record")
	}
	disk, err := diskState(root, paths)
	if err != nil {
		return err
	}
	if disk != recorded {
		return errors.New("File changed after discard. Refresh before undoing.")
	}
	err = restoreTreePaths(root, originalWorktree, originalIndex, paths)
	if err == nil {
		err = restoreIntent(root, intent)
	}
	if err != nil {
		return errors.Join(err, restoreTreePaths(root, afterWorktree, afterIndex, paths))
	}
	_, err = git(root, "update-ref", "-d", ref, commit)
	return err
}

func treeName(repo, spec string) (string, error) {
	name, err := git(repo, "rev-parse", spec)
	return strings.TrimSpace(name), err
}

func restoreTreePaths(repo, worktreeTree, indexTree string, paths []string) error {
	for _, path := range paths {
		if err := validateRestorePath(repo, path); err != nil {
			return err
		}
	}
	for _, path := range paths {
		worktreeHas, err := treeHasPath(repo, worktreeTree, path)
		if err != nil {
			return err
		}
		indexHas, err := treeHasPath(repo, indexTree, path)
		if err != nil {
			return err
		}
		if worktreeHas {
			if err = restoreSnapshotFile(repo, worktreeTree, path); err != nil {
				return err
			}
		} else if err = removeRepoPath(repo, path); err != nil && !os.IsNotExist(err) {
			return err
		}
		if indexHas {
			if _, err = git(repo, "restore", "--source="+indexTree, "--staged", "--", path); err != nil {
				return err
			}
		} else if _, err = git(repo, "rm", "--cached", "--ignore-unmatch", "-f", "--", path); err != nil {
			return err
		}
	}
	return nil
}

func uniquePaths(paths []string) []string {
	seen := make(map[string]bool, len(paths))
	result := make([]string, 0, len(paths))
	for _, path := range paths {
		if path != "" && !seen[path] {
			seen[path] = true
			result = append(result, path)
		}
	}
	return result
}

func writeCommit(repo, tree string, parents []string, message string) (string, error) {
	args := []string{"commit-tree", tree}
	for _, parent := range parents {
		args = append(args, "-p", parent)
	}
	args = append(args, "-m", message)
	extra := []string{"GIT_AUTHOR_NAME=Soviff", "GIT_AUTHOR_EMAIL=soviff@local", "GIT_COMMITTER_NAME=Soviff", "GIT_COMMITTER_EMAIL=soviff@local"}
	commit, err := gitCommand(context.Background(), 15*time.Second, repo, nil, extra, args...)
	return strings.TrimSpace(commit), err
}

func gitWithExtraEnv(repo string, env []string, args ...string) (string, error) {
	out, err := gitCommand(context.Background(), 15*time.Second, repo, nil, env, args...)
	if err != nil {
		return "", fmt.Errorf("Checkpoint git %s: %w", args[0], err)
	}
	return out, nil
}

func checkpointCommit(repo, ref string) (string, error) {
	if strings.HasPrefix(ref, "refs/soviff/checkpoints/") {
		if _, err := git(repo, "check-ref-format", ref); err != nil {
			return "", errors.New("Invalid checkpoint ref")
		}
		return commitRef(repo, ref)
	}
	if ref == "" || strings.ContainsAny(ref, "/\\") || !checkpointPart.MatchString(ref) {
		return "", errors.New("Invalid checkpoint")
	}
	refs, err := git(repo, "for-each-ref", "--format=%(refname)", "refs/soviff/checkpoints")
	if err != nil {
		return "", err
	}
	for _, candidate := range strings.Split(strings.TrimSpace(refs), "\n") {
		if candidate == "" {
			continue
		}
		if filepath.Base(candidate) == ref {
			return commitRef(repo, candidate)
		}
	}
	return "", errors.New("Checkpoint not found")
}

func changedPaths(repo, before, after string) ([]string, error) {
	output, err := git(repo, "diff", "--no-ext-diff", "--no-textconv", "--find-renames", "--name-status", "-z", before, after, "--")
	if err != nil {
		return nil, err
	}
	parts := strings.Split(output, "\x00")
	paths := []string{}
	for i := 0; i+1 < len(parts); {
		status := parts[i]
		i++
		if parts[i] == "" {
			break
		}
		paths = append(paths, parts[i])
		i++
		if strings.HasPrefix(status, "R") || strings.HasPrefix(status, "C") {
			if i >= len(parts) || parts[i] == "" {
				return nil, errors.New("Git returned an incomplete rename")
			}
			paths = append(paths, parts[i])
			i++
		}
	}
	return paths, nil
}

func restorePaths(repo, commit string, paths []string, staged bool) error {
	for _, path := range paths {
		if err := validateRestorePath(repo, path); err != nil {
			return err
		}
	}
	for _, path := range paths {
		present, err := treeHasPath(repo, commit, path)
		if err != nil {
			return err
		}
		if present {
			if err = restoreSnapshotFile(repo, commit, path); err != nil {
				return err
			}
			if staged {
				if _, err = git(repo, "restore", "--source="+commit, "--staged", "--", path); err != nil {
					return err
				}
			}
		} else {
			if err = removeRepoPath(repo, path); err != nil && !os.IsNotExist(err) {
				return err
			}
		}
	}
	return nil
}

func restoreSnapshotFile(repo, tree, path string) error {
	line, err := git(repo, "ls-tree", "-z", tree, "--", path)
	if err != nil {
		return err
	}
	meta, _, found := strings.Cut(line, "\t")
	fields := strings.Fields(meta)
	if !found || len(fields) != 3 {
		return errors.New("Missing snapshot entry")
	}
	if fields[0] != "100644" && fields[0] != "100755" {
		if fields[0] != "120000" {
			return errors.New("Cannot replace a directory or submodule from a checkpoint")
		}
		_, err = git(repo, "restore", "--source="+tree, "--worktree", "--", path)
		return err
	}
	root, err := os.OpenRoot(repo)
	if err != nil {
		return err
	}
	defer root.Close()
	dir := filepath.Dir(path)
	if err = root.MkdirAll(dir, 0755); err != nil {
		return err
	}
	id, err := newID()
	if err != nil {
		return err
	}
	tmp := filepath.Join(dir, ".soviff-restore-"+id)
	mode := os.FileMode(0666)
	if fields[0] == "100755" {
		mode = 0777
	}
	out, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	defer root.Remove(tmp)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", "-C", repo, "cat-file", "blob", fields[2])
	cmd.Env, cmd.Stdout, cmd.Stderr = gitEnvironment(), out, io.Discard
	err = cmd.Run()
	closeErr := out.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return root.Rename(tmp, path)
}

func treeHasPath(repo, commit, path string) (bool, error) {
	_, err := git(repo, "cat-file", "-e", commit+":"+path)
	if err == nil {
		return true, nil
	}
	if strings.Contains(err.Error(), "Not a valid object name") || strings.Contains(err.Error(), "does not exist") || strings.Contains(err.Error(), "path '") {
		return false, nil
	}
	return false, err
}

func validateRepoPath(path string) error {
	if !cleanRelativePath(path) || strings.Contains("/"+strings.ToLower(strings.ReplaceAll(path, "\\", "/"))+"/", "/.git/") {
		return errors.New("Invalid repository path")
	}
	return nil
}

func validateRestorePath(repo, path string) error {
	if err := validateRepoPath(path); err != nil {
		return err
	}
	for dir := filepath.Dir(path); dir != "."; dir = filepath.Dir(dir) {
		info, err := os.Lstat(filepath.Join(repo, dir))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return errors.New("A snapshot path now passes through a symbolic link")
		}
	}
	return nil
}

func removeRepoPath(repo, path string) error {
	root, err := os.OpenRoot(repo)
	if err != nil {
		return err
	}
	defer root.Close()
	return root.Remove(path)
}

func GCCheckpointRefs(repo, threadID string, olderThan time.Time) error {
	root, err := Root(repo)
	if err != nil {
		return err
	}
	if threadID != "" && !checkpointPart.MatchString(threadID) {
		return errors.New("Invalid thread ID")
	}
	refs, err := git(root, "for-each-ref", "--format=%(refname) %(committerdate:unix)", "refs/soviff/checkpoints")
	if err != nil {
		return err
	}
	for _, line := range strings.Split(strings.TrimSpace(refs), "\n") {
		fields := strings.Fields(line)
		if len(fields) != 2 || fields[0] == "" {
			continue
		}
		if threadID != "" && !strings.HasPrefix(fields[0], "refs/soviff/checkpoints/"+threadID+"/") {
			continue
		}
		if olderThan.IsZero() {
			if threadID == "" {
				continue
			}
		} else {
			seconds, parseErr := strconv.ParseInt(fields[1], 10, 64)
			if parseErr != nil || !time.Unix(seconds, 0).Before(olderThan) {
				continue
			}
		}
		if _, err = git(root, "update-ref", "-d", fields[0]); err != nil {
			return err
		}
	}
	if olderThan.IsZero() {
		return nil
	}
	discardRefs, err := git(root, "for-each-ref", "--format=%(refname) %(committerdate:unix)", "refs/soviff/discard")
	if err != nil {
		return err
	}
	for _, line := range strings.Split(strings.TrimSpace(discardRefs), "\n") {
		fields := strings.Fields(line)
		if len(fields) != 2 || fields[0] == "" {
			continue
		}
		seconds, parseErr := strconv.ParseInt(fields[1], 10, 64)
		if parseErr != nil || !time.Unix(seconds, 0).Before(olderThan) {
			continue
		}
		if _, err = git(root, "update-ref", "-d", fields[0]); err != nil {
			return err
		}
	}
	return nil
}
