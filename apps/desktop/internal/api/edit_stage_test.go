package api

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func stageLineEdit(t *testing.T, repo, path string, original []byte, start, end int, replacement []byte) error {
	t.Helper()
	expected, err := readCheckout(repo, true)
	if err != nil {
		t.Fatal(err)
	}
	filePath := filepath.Join(repo, path)
	updated := replaceFileLines(splitFileLines(original), start, end, replacement)
	if err := os.WriteFile(filePath, updated, 0600); err != nil {
		t.Fatal(err)
	}
	return stageEditedLines(repo, path, original, start, end, replacement, expected)
}

func TestStageEditedLinesPreservesAdjacentUnstagedChanges(t *testing.T) {
	dir := repo(t)
	write(t, dir, "hello.go", "a\nb\nc\nd\n")
	run(t, dir, "add", "hello.go")
	run(t, dir, "commit", "--amend", "--no-edit")
	original := []byte("a\nB_agent\nC_unrelated\nd\n")
	write(t, dir, "hello.go", string(original))
	if err := stageLineEdit(t, dir, "hello.go", original, 2, 2, []byte("B_final\n")); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "show", ":hello.go"); got != "a\nB_final\nc\nd" {
		t.Fatalf("staged content = %q", got)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "hello.go")); err != nil || string(got) != "a\nB_final\nC_unrelated\nd\n" {
		t.Fatalf("worktree content = %q, %v", got, err)
	}
	if got := run(t, dir, "diff", "--", "hello.go"); !strings.Contains(got, "+C_unrelated") || !strings.Contains(got, "-c") {
		t.Fatalf("adjacent worktree edit was not preserved: %s", got)
	}
}

func TestStageEditedLinesPreservesMixedIndexAndWorktreeEdits(t *testing.T) {
	dir := repo(t)
	write(t, dir, "hello.go", "a\nb\nc\nd\n")
	run(t, dir, "add", "hello.go")
	run(t, dir, "commit", "--amend", "--no-edit")
	write(t, dir, "hello.go", "A_staged\nb\nc\nd\n")
	run(t, dir, "add", "hello.go")
	original := []byte("A_staged\nB_agent\nC_unrelated\nd\n")
	write(t, dir, "hello.go", string(original))
	if err := stageLineEdit(t, dir, "hello.go", original, 2, 2, []byte("B_final\n")); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "show", ":hello.go"); got != "A_staged\nB_final\nc\nd" {
		t.Fatalf("staged content = %q", got)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "hello.go")); err != nil || string(got) != "A_staged\nB_final\nC_unrelated\nd\n" {
		t.Fatalf("worktree content = %q, %v", got, err)
	}
}

func TestStageEditedLinesAddsOnlySelectedUntrackedLines(t *testing.T) {
	dir := repo(t)
	original := []byte("first\nsecond\nthird\n")
	write(t, dir, "new.txt", string(original))
	if err := stageLineEdit(t, dir, "new.txt", original, 2, 2, []byte("updated\n")); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "show", ":new.txt"); got != "updated" {
		t.Fatalf("staged untracked content = %q", got)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "new.txt")); err != nil || string(got) != "first\nupdated\nthird\n" {
		t.Fatalf("worktree content = %q, %v", got, err)
	}
}

func TestStageEditedLinesSupportsSelectedInsertion(t *testing.T) {
	dir := repo(t)
	write(t, dir, "hello.go", "a\nb\nc\n")
	run(t, dir, "add", "hello.go")
	run(t, dir, "commit", "--amend", "--no-edit")
	original := []byte("a\ninserted\nb\nc\n")
	write(t, dir, "hello.go", string(original))
	if err := stageLineEdit(t, dir, "hello.go", original, 2, 2, []byte("edited insertion\n")); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "show", ":hello.go"); got != "a\nedited insertion\nb\nc" {
		t.Fatalf("staged content = %q", got)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "hello.go")); err != nil || string(got) != "a\nedited insertion\nb\nc\n" {
		t.Fatalf("worktree content = %q, %v", got, err)
	}
}

func TestStageEditedLinesSupportsWholeUnevenReplacement(t *testing.T) {
	dir := repo(t)
	write(t, dir, "hello.go", "a\nb\nc\nd\n")
	run(t, dir, "add", "hello.go")
	run(t, dir, "commit", "--amend", "--no-edit")
	original := []byte("a\nB_agent\nC_unrelated\nd\n")
	write(t, dir, "hello.go", string(original))
	if err := stageLineEdit(t, dir, "hello.go", original, 2, 3, []byte("B_final\nC_kept\nD_new\n")); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "show", ":hello.go"); got != "a\nB_final\nC_kept\nD_new\nd" {
		t.Fatalf("staged content = %q", got)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "hello.go")); err != nil || string(got) != "a\nB_final\nC_kept\nD_new\nd\n" {
		t.Fatalf("worktree content = %q, %v", got, err)
	}
}

func TestStageEditedLinesRejectsPartialUnevenReplacement(t *testing.T) {
	dir := repo(t)
	write(t, dir, "hello.go", "a\nb\nd\n")
	run(t, dir, "add", "hello.go")
	run(t, dir, "commit", "--amend", "--no-edit")
	original := []byte("a\nB_agent\nC_unrelated\nd\n")
	write(t, dir, "hello.go", string(original))
	expected, err := readCheckout(dir, true)
	if err != nil {
		t.Fatal(err)
	}
	updated := replaceFileLines(splitFileLines(original), 2, 2, []byte("B_final\n"))
	if err := os.WriteFile(filepath.Join(dir, "hello.go"), updated, 0600); err != nil {
		t.Fatal(err)
	}
	if err := stageEditedLines(dir, "hello.go", original, 2, 2, []byte("B_final\n"), expected); err == nil || !strings.Contains(err.Error(), "ambiguous") {
		t.Fatalf("expected ambiguous partial replacement error, got %v", err)
	}
	if got := run(t, dir, "show", ":hello.go"); got != "a\nb\nd" {
		t.Fatalf("failed edit changed the index: %q", got)
	}
}

func TestStageEditedLinesHonorsCRLF(t *testing.T) {
	dir := repo(t)
	write(t, dir, ".gitattributes", "hello.go text eol=crlf\n")
	write(t, dir, "hello.go", "a\r\nb\r\nc\r\nd\r\n")
	run(t, dir, "add", ".")
	run(t, dir, "commit", "--amend", "--no-edit")
	original := []byte("a\r\nB_agent\r\nC_unrelated\r\nd\r\n")
	write(t, dir, "hello.go", string(original))
	if err := stageLineEdit(t, dir, "hello.go", original, 2, 2, []byte("B_final\r\n")); err != nil {
		t.Fatal(err)
	}
	staged, err := git(dir, "cat-file", "--filters", "--path=hello.go", ":hello.go")
	if err != nil || staged != "a\r\nB_final\r\nc\r\nd\r\n" {
		t.Fatalf("staged checkout content = %q, %v", staged, err)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "hello.go")); err != nil || !bytes.Equal(got, []byte("a\r\nB_final\r\nC_unrelated\r\nd\r\n")) {
		t.Fatalf("worktree content = %q, %v", got, err)
	}
}

func TestStageEditedLinesRejectsAmbiguousRepeatedLines(t *testing.T) {
	dir := repo(t)
	write(t, dir, "hello.go", "x\nx\n")
	run(t, dir, "add", "hello.go")
	run(t, dir, "commit", "--amend", "--no-edit")
	original := []byte("x\nx\nx\n")
	write(t, dir, "hello.go", "x\nchanged\nx\n")
	expected, err := readCheckout(dir, true)
	if err != nil {
		t.Fatal(err)
	}
	if err := stageEditedLines(dir, "hello.go", original, 2, 2, []byte("changed\n"), expected); err == nil || !strings.Contains(err.Error(), "repeated") {
		t.Fatalf("expected ambiguous repeated-line error, got %v", err)
	}
}

func TestStageEditedLinesMapsRepeatedLinesDirectlyWhenUnchanged(t *testing.T) {
	dir := repo(t)
	write(t, dir, "hello.go", "x\nx\nx\n")
	run(t, dir, "add", "hello.go")
	run(t, dir, "commit", "--amend", "--no-edit")
	original := []byte("x\nx\nx\n")
	if err := stageLineEdit(t, dir, "hello.go", original, 2, 2, []byte("changed\n")); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "show", ":hello.go"); got != "x\nchanged\nx" {
		t.Fatalf("staged content = %q", got)
	}
}

func TestStageEditedLinesMatchesIndexWhenGitConvertsLineEndings(t *testing.T) {
	for _, ending := range []string{"\n", "\r\n"} {
		dir := repo(t)
		run(t, dir, "config", "core.autocrlf", "true")
		write(t, dir, "hello.go", strings.ReplaceAll("a\nb\nc\nd\n", "\n", ending))
		run(t, dir, "add", "hello.go")
		run(t, dir, "commit", "--amend", "--no-edit")
		original := []byte(strings.ReplaceAll("a\nB_agent\nC_unrelated\nd\n", "\n", ending))
		write(t, dir, "hello.go", string(original))
		if err := stageLineEdit(t, dir, "hello.go", original, 2, 2, []byte("B_final"+ending)); err != nil {
			t.Fatalf("%q: %v", ending, err)
		}
		if got := run(t, dir, "show", ":hello.go"); got != "a\nB_final\nc\nd" {
			t.Fatalf("%q: staged content = %q", ending, got)
		}
	}
}

func TestStageEditedLinesWorksInUnbornRepository(t *testing.T) {
	dir := t.TempDir()
	run(t, dir, "init", "-b", "main")
	run(t, dir, "config", "user.name", "Review Tests")
	run(t, dir, "config", "user.email", "test@example.invalid")
	original := []byte("first\nsecond\n")
	write(t, dir, "new.txt", string(original))
	if err := stageLineEdit(t, dir, "new.txt", original, 2, 2, []byte("updated\n")); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "show", ":new.txt"); got != "updated" {
		t.Fatalf("staged content = %q", got)
	}
}

func TestStageEditedLinesRejectsConcurrentWorktreeAndIndexChanges(t *testing.T) {
	dir := repo(t)
	original := []byte("a\nb\nc\n")
	expected, err := readCheckout(dir, true)
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "hello.go", "a\nB\nC\n")
	write(t, dir, "other.txt", "concurrent\n")
	if err := stageEditedLines(dir, "hello.go", original, 2, 2, []byte("B\n"), expected); err == nil || !strings.Contains(err.Error(), "file changed") {
		t.Fatalf("expected concurrent worktree error, got %v", err)
	}
	run(t, dir, "add", "other.txt")
	write(t, dir, "hello.go", "a\nB\nc\n")
	if err := stageEditedLines(dir, "hello.go", original, 2, 2, []byte("B\n"), expected); err == nil || !strings.Contains(err.Error(), "Staged content or branch changed") {
		t.Fatalf("expected stale index error, got %v", err)
	}
}

func TestStageEditedLinesRejectsCustomGitFilter(t *testing.T) {
	dir := repo(t)
	run(t, dir, "config", "filter.sample.clean", "cat")
	run(t, dir, "config", "filter.sample.smudge", "cat")
	write(t, dir, ".gitattributes", "hello.go filter=sample\n")
	run(t, dir, "add", ".gitattributes")
	run(t, dir, "commit", "-m", "Add filter")
	original := []byte("package hello\n\nvar Value = 1\n")
	write(t, dir, "hello.go", "package hello\n\nvar Value = 2\n")
	expected, err := readCheckout(dir, true)
	if err != nil {
		t.Fatal(err)
	}
	updated := replaceFileLines(splitFileLines(original), 3, 3, []byte("var Value = 3\n"))
	if err := os.WriteFile(filepath.Join(dir, "hello.go"), updated, 0600); err != nil {
		t.Fatal(err)
	}
	if err := stageEditedLines(dir, "hello.go", original, 3, 3, []byte("var Value = 3\n"), expected); err == nil || !strings.Contains(err.Error(), "custom Git filter") {
		t.Fatalf("expected custom filter error, got %v", err)
	}
	if got := run(t, dir, "show", ":hello.go"); got != "package hello\n\nvar Value = 1" {
		t.Fatalf("filter rejection changed the index: %q", got)
	}
}

func TestStageEditedLinesPartialInsertionAndRepeatedContext(t *testing.T) {
	for _, tc := range []struct {
		name    string
		index   string
		working string
		line    int
		want    string
	}{
		{"one of three additions", "a\nz\n", "a\nfirst\nsecond\nthird\nz\n", 3, "a\nreviewed\nz"},
		{"brace separated by unique context", "a\n}\nb\n}\nc\n", "a\n}\nb\n}\nextra\nc\n", 2, "a\nreviewed\nb\n}\nc"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := repo(t)
			write(t, dir, "hello.go", tc.index)
			run(t, dir, "add", "hello.go")
			if err := stageLineEdit(t, dir, "hello.go", []byte(tc.working), tc.line, tc.line, []byte("reviewed\n")); err != nil {
				t.Fatal(err)
			}
			if got := run(t, dir, "show", ":hello.go"); got != tc.want {
				t.Fatal(got)
			}
		})
	}
}

func TestStageEditedLinesPreservesIndexWhenAttributesChange(t *testing.T) {
	dir := repo(t)
	run(t, dir, "config", "core.autocrlf", "false")
	write(t, dir, "hello.go", "first\r\nsecond\r\n")
	run(t, dir, "add", "hello.go")
	write(t, dir, ".gitattributes", "hello.go text eol=lf\n")
	tree := run(t, dir, "write-tree")
	if err := stageLineEdit(t, dir, "hello.go", []byte("first\r\nsecond\r\n"), 1, 1, []byte("reviewed\r\n")); err == nil {
		t.Fatal("normalized unrelated indexed bytes")
	}
	if tree != run(t, dir, "write-tree") {
		t.Fatal("index changed")
	}
}
