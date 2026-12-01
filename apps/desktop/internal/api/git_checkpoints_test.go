package api

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func restoreTestCheckpoint(repo string, before, after Checkpoint) error {
	turns := []model.Turn{{CheckpointBefore: before.Ref, CheckpointAfter: after.Ref}}
	paths, err := checkpointRevertPaths(repo, before.Ref, after.Ref, turns, 0)
	if err != nil {
		return err
	}
	return restoreCheckpointPaths(repo, before.Ref, paths)
}

func TestCheckpointSnapshotPreservesIndexAndStatus(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "hello.go", "package hello\n\nvar Value = 2\n")
	run(t, dir, "add", "hello.go")
	write(t, dir, "hello.go", "package hello\n\nvar Value = 3\n")
	write(t, dir, "ignored.bin", "\x00\x01\xff")
	run(t, dir, "add", "-f", "ignored.bin")
	head := run(t, dir, "rev-parse", "HEAD")
	reflog := run(t, dir, "reflog", "show", "HEAD")
	indexTree, err := stagedTree(dir)
	if err != nil {
		t.Fatal(err)
	}
	beforeStatus := run(t, dir, "status", "--porcelain=v2", "-z")
	beforeTree := run(t, dir, "ls-files", "--stage")
	beforeIndex, err := os.ReadFile(filepath.Join(dir, ".git", "index"))
	if err != nil {
		t.Fatal(err)
	}
	checkpoint, err := CreateCheckpoint(dir, "thread1", "turn1", "before")
	if err != nil {
		t.Fatal(err)
	}
	if checkpoint.Head != head || checkpoint.Branch != "main" || checkpoint.IndexTree != strings.TrimSpace(indexTree) || run(t, dir, "reflog", "show", "HEAD") != reflog {
		t.Fatalf("checkpoint metadata or reflog changed: %+v", checkpoint)
	}
	if checkpoint.Ref != "refs/hunklo/checkpoints/thread1/turn1-before" {
		t.Fatalf("unexpected ref: %s", checkpoint.Ref)
	}
	if got := run(t, dir, "status", "--porcelain=v2", "-z"); got != beforeStatus {
		t.Fatalf("snapshot changed status: %q != %q", got, beforeStatus)
	}
	if got := run(t, dir, "ls-files", "--stage"); got != beforeTree {
		t.Fatalf("snapshot changed index tree: %s != %s", got, beforeTree)
	}
	afterIndex, err := os.ReadFile(filepath.Join(dir, ".git", "index"))
	if err != nil || !bytes.Equal(beforeIndex, afterIndex) {
		t.Fatalf("snapshot changed index bytes: %v", err)
	}
}

func TestCheckpointRevertRestoresBinaryRenameAndUntracked(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "image.bin", "\x00\x01\xff\x02")
	run(t, dir, "add", "image.bin")
	run(t, dir, "commit", "-m", "Add binary")
	before, err := CreateCheckpoint(dir, "thread2", "turn1", "before")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(filepath.Join(dir, "hello.go"), filepath.Join(dir, "renamed.go")); err != nil {
		t.Fatal(err)
	}
	write(t, dir, "image.bin", "\x00\xff\x00\xff")
	write(t, dir, "new file.bin", "\x00new\xff")
	after, err := CreateCheckpoint(dir, "thread2", "turn1", "after")
	if err != nil {
		t.Fatal(err)
	}
	if err = restoreTestCheckpoint(dir, before, after); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(dir, "renamed.go")); !os.IsNotExist(err) {
		t.Fatalf("renamed file remains: %v", err)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "hello.go")); err != nil || string(got) != "package hello\n\nvar Value = 1\n" {
		t.Fatalf("original path was not restored: %q %v", got, err)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "image.bin")); err != nil || !bytes.Equal(got, []byte("\x00\x01\xff\x02")) {
		t.Fatalf("binary file was not restored: %v %v", got, err)
	}
	if _, err = os.Stat(filepath.Join(dir, "new file.bin")); !os.IsNotExist(err) {
		t.Fatalf("untracked file remains: %v", err)
	}
}

func TestCheckpointRevertRejectsChangesAfterExpectedCheckpoint(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	before, err := CreateCheckpoint(dir, "thread3", "turn1", "before")
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "hello.go", "package hello\n\nvar Value = 2\n")
	after, err := CreateCheckpoint(dir, "thread3", "turn1", "after")
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "hello.go", "later user edit\n")
	if err = restoreTestCheckpoint(dir, before, after); err == nil {
		t.Fatal("expected later changes to block revert")
	}
}

func TestDiscardAndUndoRestoreStagedAndBinaryContent(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "hello.go", "package hello\n\nvar Value = 2\n")
	run(t, dir, "add", "hello.go")
	beforeWorktree, err := os.ReadFile(filepath.Join(dir, "hello.go"))
	if err != nil {
		t.Fatal(err)
	}
	beforeIndex := run(t, dir, "write-tree")
	diff, err := ReadDiff(Query{Repo: dir, Mode: "staged", Path: "hello.go"})
	if err != nil {
		t.Fatal(err)
	}
	token, err := Discard(dir, "staged", "hello.go", nil, diff.Hash)
	if err != nil {
		t.Fatal(err)
	}
	if string(beforeWorktree) == "" {
		t.Fatal("empty setup")
	}
	if err = UndoDiscard(dir, token); err != nil {
		t.Fatal(err)
	}
	afterWorktree, err := os.ReadFile(filepath.Join(dir, "hello.go"))
	if err != nil || !bytes.Equal(beforeWorktree, afterWorktree) {
		t.Fatalf("undo did not restore working bytes: %q %v", afterWorktree, err)
	}
	if got := run(t, dir, "write-tree"); got != beforeIndex {
		t.Fatalf("undo did not restore index: %s != %s", got, beforeIndex)
	}
	write(t, dir, "image.bin", "\x00\x01\xff")
	binaryDiff, err := ReadDiff(Query{Repo: dir, Mode: "working", Path: "image.bin"})
	if err != nil {
		t.Fatal(err)
	}
	binaryToken, err := Discard(dir, "working", "image.bin", nil, binaryDiff.Hash)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(dir, "image.bin")); !os.IsNotExist(err) {
		t.Fatalf("discard did not remove untracked binary: %v", err)
	}
	write(t, dir, "unrelated.txt", "user edit after discard\n")
	if err = UndoDiscard(dir, binaryToken); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "image.bin")); err != nil || !bytes.Equal(got, []byte("\x00\x01\xff")) {
		t.Fatalf("undo did not restore binary bytes: %v %v", got, err)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "unrelated.txt")); err != nil || string(got) != "user edit after discard\n" {
		t.Fatalf("undo changed an unrelated file: %q %v", got, err)
	}
}

func TestDiscardRejectsMixedStagedFileAndUndoRejectsStaleTarget(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "hello.go", "package hello\n\nvar Value = 2\n")
	run(t, dir, "add", "hello.go")
	write(t, dir, "hello.go", "package hello\n\nvar Value = 3\n")
	diff, err := ReadDiff(Query{Repo: dir, Mode: "staged", Path: "hello.go"})
	if err != nil {
		t.Fatal(err)
	}
	beforeStatus := run(t, dir, "status", "--porcelain=v2")
	if _, err = Discard(dir, "staged", "hello.go", nil, diff.Hash); err == nil {
		t.Fatal("expected mixed staged file discard to be rejected")
	}
	if got := run(t, dir, "status", "--porcelain=v2"); got != beforeStatus {
		t.Fatalf("rejected discard changed status: %q != %q", got, beforeStatus)
	}
	write(t, dir, "hello.go", "package hello\n\nvar Value = 2\n")
	diff, err = ReadDiff(Query{Repo: dir, Mode: "staged", Path: "hello.go"})
	if err != nil {
		t.Fatal(err)
	}
	token, err := Discard(dir, "staged", "hello.go", nil, diff.Hash)
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "hello.go", "later user edit\n")
	if err = UndoDiscard(dir, token); err == nil {
		t.Fatal("expected stale same-file undo to be rejected")
	}
	if got, err := os.ReadFile(filepath.Join(dir, "hello.go")); err != nil || string(got) != "later user edit\n" {
		t.Fatalf("stale undo changed file: %q %v", got, err)
	}
}

func TestCheckpointGCByThreadAndAge(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	first, err := CreateCheckpoint(dir, "thread4", "turn1", "before")
	if err != nil {
		t.Fatal(err)
	}
	second, err := CreateCheckpoint(dir, "thread5", "turn1", "before")
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "untracked.bin", "\x00\xff")
	diff, err := ReadDiff(Query{Repo: dir, Mode: "working", Path: "untracked.bin"})
	if err != nil {
		t.Fatal(err)
	}
	discardRef, err := Discard(dir, "working", "untracked.bin", nil, diff.Hash)
	if err != nil {
		t.Fatal(err)
	}
	if err = GCCheckpointRefs(dir, "", time.Now().Add(-30*24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err = GCCheckpointRefs(dir, "thread4", time.Time{}); err != nil {
		t.Fatal(err)
	}
	if _, err = git(dir, "show-ref", "--verify", first.Ref); err == nil {
		t.Fatal("thread checkpoint ref remains")
	}
	if _, err = git(dir, "show-ref", "--verify", second.Ref); err != nil {
		t.Fatal("unrelated checkpoint ref was removed")
	}
	if _, err = git(dir, "show-ref", "--verify", discardRef); err != nil {
		t.Fatal("fresh discard ref was removed")
	}
	if err = GCCheckpointRefs(dir, "", time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err = git(dir, "show-ref", "--verify", second.Ref); err == nil {
		t.Fatal("old checkpoint ref remains")
	}
	if _, err = git(dir, "show-ref", "--verify", discardRef); err == nil {
		t.Fatal("old discard ref remains")
	}
}

func TestCheckpointAndUndoPreserveRawLineEndings(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, ".gitattributes", "*.txt text eol=lf\n")
	write(t, dir, "notes.txt", "first\r\nsecond\nlast")
	run(t, dir, "add", ".")
	before, err := CreateCheckpoint(dir, "raw", "one", "before")
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "notes.txt", "edited\r\nsecond\nlast")
	after, err := CreateCheckpoint(dir, "raw", "one", "after")
	if err != nil {
		t.Fatal(err)
	}
	diff, err := ReadDiff(Query{Repo: dir, Mode: "working", Path: "notes.txt"})
	if err != nil {
		t.Fatal(err)
	}
	token, err := Discard(dir, "working", "notes.txt", nil, diff.Hash)
	if err != nil {
		t.Fatal(err)
	}
	if err = UndoDiscard(dir, token); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "notes.txt"))
	if err != nil || string(data) != "edited\r\nsecond\nlast" {
		t.Fatalf("undo bytes %q, %v", data, err)
	}
	if err = restoreTestCheckpoint(dir, before, after); err != nil {
		t.Fatal(err)
	}
	data, err = os.ReadFile(filepath.Join(dir, "notes.txt"))
	if err != nil || string(data) != "first\r\nsecond\nlast" {
		t.Fatalf("checkpoint bytes %q, %v", data, err)
	}
}

func TestUndoStagedBinaryRename(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	content := strings.Repeat("\x00\xffAB", 40)
	write(t, dir, "old.bin", content)
	run(t, dir, "add", "old.bin")
	run(t, dir, "commit", "-m", "original")
	run(t, dir, "mv", "old.bin", "new.bin")
	index := run(t, dir, "ls-files", "--stage")
	diff, err := ReadDiff(Query{Repo: dir, Mode: "staged", Path: "new.bin"})
	if err != nil {
		t.Fatal(err)
	}
	token, err := Discard(dir, "staged", "new.bin", nil, diff.Hash)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(dir, "new.bin")); !os.IsNotExist(err) {
		t.Fatalf("rename target still exists: %v", err)
	}
	if err = UndoDiscard(dir, token); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "new.bin"))
	if err != nil || string(data) != content || run(t, dir, "ls-files", "--stage") != index {
		t.Fatalf("did not restore rename: %v", err)
	}
	if _, err = os.Stat(filepath.Join(dir, "old.bin")); !os.IsNotExist(err) {
		t.Fatalf("rename source still exists: %v", err)
	}
}

func TestUndoStagingPreservesWorkingAndOtherStagedEdits(t *testing.T) {
	t.Parallel()
	d := repo(t)
	a := &API{}
	write(t, d, "hello.go", "partially staged\n")
	run(t, d, "add", "hello.go")
	write(t, d, "hello.go", "fully staged\n")
	version, err := readCheckout(d, true)
	if err != nil {
		t.Fatal(err)
	}
	q := Query{Repo: d, Mode: "unstaged", Path: "hello.go"}
	preview, err := IndexPreview(q)
	if err != nil {
		t.Fatal(err)
	}
	hunk := 0
	result, err := a.updateIndexWithUndo(Request{Query: q, GitAction: GitAction{Hash: preview.Hash, HunkIndex: &hunk}}, version)
	if err != nil {
		t.Fatal(err)
	}
	write(t, d, "later.txt", "more\n")
	run(t, d, "add", "later.txt")
	write(t, d, "hello.go", "later working text\n")
	if err = a.undoIndex(d, result["undoToken"]); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(d, "hello.go"))
	if err != nil || string(data) != "later working text\n" || run(t, d, "show", ":hello.go") != "partially staged" || run(t, d, "show", ":later.txt") != "more" {
		t.Fatalf("undo did not preserve index and worktree: %q, %v", data, err)
	}
}

func TestDiscardOnlyStagedChangesInMixedFile(t *testing.T) {
	t.Parallel()
	d := repo(t)
	original := "start\n" + strings.Repeat("middle\n", 22) + "end\n"
	write(t, d, "mixed.txt", original)
	run(t, d, "add", "mixed.txt")
	run(t, d, "commit", "-m", "original")
	staged := strings.Replace(original, "start", "staged", 1)
	write(t, d, "mixed.txt", staged)
	run(t, d, "add", "mixed.txt")
	working := strings.Replace(staged, "end", "working", 1)
	write(t, d, "mixed.txt", working)
	diff, err := ReadDiff(Query{Repo: d, Mode: "staged", Path: "mixed.txt"})
	if err != nil {
		t.Fatal(err)
	}
	token, err := Discard(d, "staged", "mixed.txt", nil, diff.Hash)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(d, "mixed.txt"))
	if err != nil || string(data) != strings.Replace(original, "end", "working", 1) || run(t, d, "diff", "--cached") != "" {
		t.Fatal("discard changed unstaged content", err)
	}
	if err = UndoDiscard(d, token); err != nil {
		t.Fatal(err)
	}
	data, err = os.ReadFile(filepath.Join(d, "mixed.txt"))
	if err != nil || string(data) != working || run(t, d, "show", ":mixed.txt") != strings.TrimSpace(staged) {
		t.Fatal("mixed index or worktree differs after undo", err)
	}
}
