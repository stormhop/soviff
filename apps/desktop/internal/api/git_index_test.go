package api

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestIndexHunksStageAndUnstageOneChange(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	lines := []string{"package hello", "", "var First = 1"}
	for i := 0; i < 32; i++ {
		lines = append(lines, "")
	}
	lines = append(lines, "var Second = 1", "")
	baseline := strings.Replace(strings.Join(lines, "\n"), "First = 1", "First = 0", 1)
	baseline = strings.Replace(baseline, "Second = 1", "Second = 0", 1)
	write(t, dir, "hello.go", baseline)
	run(t, dir, "add", "hello.go")
	run(t, dir, "commit", "--amend", "--no-edit")
	write(t, dir, "hello.go", strings.Join(lines, "\n"))
	query := Query{Repo: dir, Mode: "unstaged", Path: "hello.go"}
	preview, err := IndexPreview(query)
	if err != nil || !preview.CanSelectHunks {
		t.Fatalf("preview: %+v, %v", preview, err)
	}
	hunks := selectableHunks(mustIndexPatch(t, query))
	if len(hunks) != 2 {
		t.Fatalf("expected two hunks, got %d", len(hunks))
	}
	first := 0
	if err := ChangeIndex(query, preview.Hash, &first); err != nil {
		t.Fatal(err)
	}
	staged := run(t, dir, "diff", "--cached", "--numstat")
	unstaged := run(t, dir, "diff", "--numstat")
	if !strings.HasPrefix(staged, "1\t1\thello.go") || !strings.HasPrefix(unstaged, "1\t1\thello.go") {
		t.Fatalf("staged or unstaged hunk was lost: %q %q", staged, unstaged)
	}
	content, err := os.ReadFile(filepath.Join(dir, "hello.go"))
	if err != nil || !strings.Contains(string(content), "var Second = 1") {
		t.Fatalf("working file changed: %v", err)
	}
	stagedQuery := Query{Repo: dir, Mode: "staged", Path: "hello.go"}
	stagedPreview, err := IndexPreview(stagedQuery)
	if err != nil || !stagedPreview.CanSelectHunks {
		t.Fatalf("staged preview: %+v, %v", stagedPreview, err)
	}
	first = 0
	if err := ChangeIndex(stagedQuery, stagedPreview.Hash, &first); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "diff", "--cached", "--numstat"); got != "" {
		t.Fatalf("partial unstage left index changes: %q", got)
	}
	if got := run(t, dir, "diff", "--numstat"); !strings.HasPrefix(got, "2\t2\thello.go") {
		t.Fatalf("partial unstage changed the working tree: %q", got)
	}
}

func TestIndexWholeFilePreservesOtherIndexAndWorkingTree(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "first.txt", "first staged\n")
	write(t, dir, "second.txt", "second unstaged\n")
	run(t, dir, "add", "first.txt")
	query := Query{Repo: dir, Mode: "unstaged", Path: "second.txt"}
	preview, err := IndexPreview(query)
	if err != nil {
		t.Fatal(err)
	}
	if err := ChangeIndex(query, preview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	staged := run(t, dir, "diff", "--cached", "--name-only")
	if !strings.Contains(staged, "first.txt") || !strings.Contains(staged, "second.txt") {
		t.Fatalf("stage changed unrelated index entries: %q", staged)
	}
	working := run(t, dir, "show", ":second.txt")
	if working != "second unstaged" {
		t.Fatalf("wrong content staged: %q", working)
	}
	content, err := os.ReadFile(filepath.Join(dir, "second.txt"))
	if err != nil || !strings.Contains(string(content), "second unstaged") {
		t.Fatalf("working file changed: %v", err)
	}
}

func TestIndexWholeFileHandlesAddsDeletesRenamesBinaryAndLiteralPaths(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	added := testcli.PortableName("- new\nfile")
	write(t, dir, added, "added\n")
	binary := "binary.dat"
	write(t, dir, binary, "\x00\x01\x02")
	query := Query{Repo: dir, Mode: "unstaged", Path: added}
	preview, err := IndexPreview(query)
	if err != nil || preview.CanSelectHunks {
		t.Fatalf("new file preview: %+v, %v", preview, err)
	}
	if err := ChangeIndex(query, preview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	query.Path = binary
	preview, err = IndexPreview(query)
	if err != nil || !preview.Binary || preview.CanSelectHunks {
		t.Fatalf("binary preview: %+v, %v", preview, err)
	}
	if err := ChangeIndex(query, preview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(dir, "hello.go"), filepath.Join(dir, "renamed.go")); err != nil {
		t.Fatal(err)
	}
	query.Path = "renamed.go"
	query = Query{Repo: dir, Mode: "unstaged", Path: "renamed.go"}
	preview, err = IndexPreview(query)
	if err != nil || preview.CanSelectHunks {
		t.Fatalf("rename preview: %+v, %v", preview, err)
	}
	if err := ChangeIndex(query, preview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(run(t, dir, "diff", "--cached", "--name-status"), "renamed.go") {
		t.Fatal("rename was not staged")
	}
	if err := os.Remove(filepath.Join(dir, "renamed.go")); err != nil {
		t.Fatal(err)
	}
	deletedQuery := Query{Repo: dir, Mode: "unstaged", Path: "renamed.go"}
	deletedPreview, err := IndexPreview(deletedQuery)
	if err != nil {
		t.Fatal(err)
	}
	if err := ChangeIndex(deletedQuery, deletedPreview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "diff", "--cached", "--name-status"); strings.Contains(got, "renamed.go") {
		t.Fatalf("deletion was not staged: %q", got)
	}
}

func TestIndexUnstageRenameKeepsWorkingTreeRename(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	if err := os.Rename(filepath.Join(dir, "hello.go"), filepath.Join(dir, "renamed.go")); err != nil {
		t.Fatal(err)
	}
	query := Query{Repo: dir, Mode: "unstaged", Path: "renamed.go"}
	preview, err := IndexPreview(query)
	if err != nil {
		t.Fatal(err)
	}
	if err := ChangeIndex(query, preview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	stagedQuery := Query{Repo: dir, Mode: "staged", Path: "renamed.go"}
	stagedPreview, err := IndexPreview(stagedQuery)
	if err != nil {
		t.Fatal(err)
	}
	if err := ChangeIndex(stagedQuery, stagedPreview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "diff", "--cached", "--name-only"); got != "" {
		t.Fatalf("rename was not fully unstaged: %q", got)
	}
	if got := run(t, dir, "diff", "--name-status"); !strings.Contains(got, "D\thello.go") {
		t.Fatalf("working tree rename was changed: %q", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "renamed.go")); err != nil {
		t.Fatalf("renamed working file disappeared: %v", err)
	}
}

func TestIndexUnstageInUnbornRepositoryPreservesWorktree(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	run(t, dir, "init", "-b", "main")
	write(t, dir, "new.txt", "partially staged content\n")
	run(t, dir, "add", "new.txt")
	query := Query{Repo: dir, Mode: "staged", Path: "new.txt"}
	preview, err := IndexPreview(query)
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "new.txt", "worktree content changed after staging\n")
	if err := ChangeIndex(query, preview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "ls-files", "--cached"); got != "" {
		t.Fatalf("unborn index still contains staged files: %q", got)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "new.txt")); err != nil || string(got) != "worktree content changed after staging\n" {
		t.Fatalf("worktree content changed: %q, %v", got, err)
	}
}

func TestIndexStageDeletedFileDoesNotStageReplacementDirectory(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	if err := os.Remove(filepath.Join(dir, "hello.go")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "hello.go"), 0700); err != nil {
		t.Fatal(err)
	}
	write(t, dir, filepath.Join("hello.go", "child.txt"), "untracked child\n")
	query := Query{Repo: dir, Mode: "unstaged", Path: "hello.go"}
	preview, err := IndexPreview(query)
	if err != nil {
		t.Fatal(err)
	}
	if err := ChangeIndex(query, preview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	staged := run(t, dir, "diff", "--cached", "--name-status")
	if !strings.Contains(staged, "D\thello.go") || strings.Contains(staged, "child.txt") {
		t.Fatalf("staging deleted file captured the replacement directory: %q", staged)
	}
	if got := run(t, dir, "ls-files", "--others", "--exclude-standard"); got != "hello.go/child.txt" {
		t.Fatalf("replacement child is not still untracked: %q", got)
	}
}

func TestIndexStaleHashAndUnsupportedHunkAreRejected(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "hello.go", "package hello\n\nvar Value = 2\n")
	query := Query{Repo: dir, Mode: "unstaged", Path: "hello.go"}
	preview, err := IndexPreview(query)
	if err != nil || !preview.CanSelectHunks {
		t.Fatalf("preview: %+v, %v", preview, err)
	}
	write(t, dir, "hello.go", "package hello\n\nvar Value = 3\n")
	if err := ChangeIndex(query, preview.Hash, nil); err == nil {
		t.Fatal("accepted a stale diff hash")
	}
	if got := run(t, dir, "diff", "--cached", "--name-only"); got != "" {
		t.Fatalf("stale stage changed index: %q", got)
	}
	write(t, dir, "hello.go", "package hello\n\nvar Value = 4\n")
	preview, err = IndexPreview(query)
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "hello.go", "package hello\n\nvar Value = 5\n")
	if err := ChangeIndex(query, preview.Hash, nil); err == nil {
		t.Fatal("accepted a stale diff hash")
	}
}

func TestSelectableHunksIgnoresDiffLookingSourceLines(t *testing.T) {
	patch := "diff --git a/file.txt b/file.txt\nindex 1111111..2222222 100644\n--- a/file.txt\n+++ b/file.txt\n@@ -1,2 +1,2 @@\n--- old source\n+++ new source\n"
	if got := len(selectableHunks(patch)); got != 1 {
		t.Fatalf("expected one selectable hunk, got %d", got)
	}
}

func TestIndexPreviewLargeUntrackedAllowsWholeFileStage(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	content := strings.Repeat("large text line\n", 180000)
	write(t, dir, "large.txt", content)
	query := Query{Repo: dir, Mode: "unstaged", Path: "large.txt"}
	preview, err := IndexPreview(query)
	if err != nil {
		t.Fatal(err)
	}
	if preview.Binary || preview.CanSelectHunks || preview.Hash == "" || !strings.Contains(strings.Join(preview.Metadata, " "), "2 MB") {
		t.Fatalf("large preview: %+v", preview)
	}
	if err := ChangeIndex(query, preview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(run(t, dir, "diff", "--cached", "--name-only"), "large.txt") {
		t.Fatal("large file was not staged")
	}
}

func TestIndexPreviewLargeUntrackedBinaryStaysBinary(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	content := append([]byte{0}, []byte(strings.Repeat("binary bytes\n", 180000))...)
	if err := os.WriteFile(filepath.Join(dir, "large.bin"), content, 0600); err != nil {
		t.Fatal(err)
	}
	query := Query{Repo: dir, Mode: "unstaged", Path: "large.bin"}
	preview, err := IndexPreview(query)
	if err != nil {
		t.Fatal(err)
	}
	if !preview.Binary || preview.CanSelectHunks || preview.Hash == "" || !strings.Contains(strings.Join(preview.Metadata, " "), "2 MB") {
		t.Fatalf("large binary preview: %+v", preview)
	}
}

func TestIndexPreviewLargeTrackedDiffSupportsWholeFileStageAndUnstage(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	oldContent := strings.Repeat("o", 3*1024*1024) + "\n"
	newContent := strings.Repeat("n", 3*1024*1024) + "\n"
	write(t, dir, "large.txt", oldContent)
	run(t, dir, "add", "large.txt")
	run(t, dir, "commit", "--amend", "--no-edit")
	write(t, dir, "large.txt", newContent)
	query := Query{Repo: dir, Mode: "unstaged", Path: "large.txt"}
	preview, err := IndexPreview(query)
	if err != nil {
		t.Fatal(err)
	}
	if preview.Binary || preview.CanSelectHunks || preview.Hash == "" || !strings.Contains(strings.Join(preview.Metadata, " "), "4 MB") {
		total := 0
		for _, line := range preview.Lines {
			total += len(line.Text)
		}
		t.Fatalf("large unstaged preview: binary=%v selectable=%v hash=%q metadata=%v lines=%d text=%d", preview.Binary, preview.CanSelectHunks, preview.Hash, preview.Metadata, len(preview.Lines), total)
	}
	if err := ChangeIndex(query, preview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	stagedQuery := Query{Repo: dir, Mode: "staged", Path: "large.txt"}
	stagedPreview, err := IndexPreview(stagedQuery)
	if err != nil {
		t.Fatal(err)
	}
	if stagedPreview.Binary || stagedPreview.Hash == "" || !strings.Contains(strings.Join(stagedPreview.Metadata, " "), "4 MB") {
		t.Fatalf("large staged preview: binary=%v selectable=%v hash=%q metadata=%v lines=%d", stagedPreview.Binary, stagedPreview.CanSelectHunks, stagedPreview.Hash, stagedPreview.Metadata, len(stagedPreview.Lines))
	}
	if err := ChangeIndex(stagedQuery, stagedPreview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "diff", "--cached", "--name-only"); got != "" {
		t.Fatalf("large change was not unstaged: %q", got)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "large.txt")); err != nil || string(got) != newContent {
		t.Fatalf("worktree content changed: %v", err)
	}
}

func TestIndexPreviewEmptyUntrackedIsNotBinary(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "empty.txt", "")
	query := Query{Repo: dir, Mode: "unstaged", Path: "empty.txt"}
	preview, err := IndexPreview(query)
	if err != nil {
		t.Fatal(err)
	}
	if preview.Binary || !strings.Contains(strings.Join(preview.Metadata, " "), "Empty file") || preview.Hash == "" {
		t.Fatalf("empty preview: %+v", preview)
	}
}

func TestIndexPreviewUntrackedHashUsesDisplayedContentAndMode(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "new.txt", "shown untracked content\n")
	query := Query{Repo: dir, Mode: "unstaged", Path: "new.txt"}
	displayed, err := ReadDiff(query)
	if err != nil {
		t.Fatal(err)
	}
	preview, err := IndexPreview(query)
	if err != nil {
		t.Fatal(err)
	}
	want, _, err := worktreeHashFromContentHash(dir, query.Path, displayed.Hash)
	if err != nil || preview.Hash != want {
		t.Fatalf("preview hash does not bind displayed content: got=%q want=%q err=%v", preview.Hash, want, err)
	}
	write(t, dir, "new.txt", "replacement content\n")
	if err := ChangeIndex(query, preview.Hash, nil); err == nil {
		t.Fatal("accepted stale untracked content")
	}
}

func mustIndexPatch(t *testing.T, q Query) string {
	t.Helper()
	_, _, patch, err := indexPreview(q)
	if err != nil {
		t.Fatal(err)
	}
	return patch
}
