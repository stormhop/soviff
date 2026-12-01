package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSelectedWorktreeIgnoresInheritedCheckout(t *testing.T) {
	source := repo(t)
	task := filepath.Join(t.TempDir(), "task")
	run(t, source, "worktree", "add", "-b", "task", task)
	write(t, source, "source.txt", "private change\n")
	run(t, source, "add", "source.txt")
	t.Setenv("GIT_DIR", filepath.Join(source, ".git"))
	t.Setenv("GIT_WORK_TREE", source)
	t.Setenv("GIT_INDEX_FILE", filepath.Join(source, ".git", "index"))
	s, err := Status(Query{Repo: task, Mode: "staged"})
	if err != nil || s.Branch != "task" || len(s.Files) != 0 {
		t.Fatalf("status used a different checkout: %+v, %v", s, err)
	}
}

func TestTaskComparisonUsesStartingCommitAndWorktree(t *testing.T) {
	t.Parallel()
	source := repo(t)
	base := run(t, source, "rev-parse", "HEAD")
	worktree := filepath.Join(t.TempDir(), "task")
	run(t, source, "worktree", "add", "-b", "task", worktree, base)
	write(t, source, "source.txt", "only in primary checkout\n")
	run(t, source, "add", "source.txt")
	run(t, source, "commit", "-m", "Advance primary checkout")

	write(t, worktree, "committed.txt", "committed in task\n")
	run(t, worktree, "add", "committed.txt")
	run(t, worktree, "commit", "-m", "Task change")
	write(t, worktree, "staged.txt", "staged in task\n")
	run(t, worktree, "add", "staged.txt")
	write(t, worktree, "hello.go", "working edit in task\n")
	write(t, worktree, "new.txt", "untracked in task\n")

	q := Query{Repo: worktree, Mode: "task", Base: base}
	snapshot, err := Status(q)
	if err != nil || snapshot.Base != base || snapshot.Head == base || len(snapshot.Files) != 4 {
		t.Fatalf("task snapshot: %+v, %v", snapshot, err)
	}
	for _, path := range []string{"committed.txt", "staged.txt", "hello.go", "new.txt"} {
		q.Path = path
		diff, err := ReadDiff(q)
		if err != nil || diff.Added != 1 {
			t.Fatalf("%s: %+v, %v", path, diff, err)
		}
	}
	q.Base = "main"
	if _, err := Status(q); err == nil {
		t.Fatal("accepted a moving branch as the starting commit")
	}

	store := &Store{Dir: t.TempDir()}
	if err := store.Remember(source); err != nil {
		t.Fatal(err)
	}
	api := &API{Store: store}
	req := Query{Repo: worktree, Mode: "task", Base: base}
	body, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest("POST", "/api/status", bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	api.ServeHTTP(response, request)
	prefs := store.Preferences()
	if response.Code != http.StatusOK || prefs.Repo != source || len(prefs.Recent) != 1 {
		t.Fatalf("task review changed repository selection: %s, %+v", response.Body, prefs)
	}
}

func run(t *testing.T, dir string, args ...string) string {
	t.Helper()
	s, e := git(dir, args...)
	if e != nil {
		t.Fatal(e)
	}
	return strings.TrimSpace(s)
}
func write(t *testing.T, dir, path, body string) {
	t.Helper()
	p := filepath.Join(dir, path)
	if e := os.MkdirAll(filepath.Dir(p), 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(p, []byte(body), 0600); e != nil {
		t.Fatal(e)
	}
}
func repo(t *testing.T) string {
	t.Helper()
	d := t.TempDir()
	run(t, d, "init", "-b", "main")
	run(t, d, "config", "user.name", "Review Tests")
	run(t, d, "config", "user.email", "test@example.invalid")
	write(t, d, "hello.go", "package hello\n\nvar Value = 1\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-m", "Initial")
	return d
}
func TestComparisons(t *testing.T) {
	t.Parallel()
	d := repo(t)
	write(t, d, "hello.go", "package hello\n\nvar Value = 2\n")
	run(t, d, "add", "hello.go")
	write(t, d, "hello.go", "package hello\n\nvar Value = 3\n")
	write(t, d, "new file.txt", "new\n")
	for _, mode := range []string{"working", "staged"} {
		q := Query{Repo: d, Mode: mode, Path: "hello.go"}
		s, e := Status(q)
		if e != nil {
			t.Fatal(e)
		}
		want := 1
		if mode == "working" {
			want = 2
		}
		if len(s.Files) != want {
			t.Fatalf("%s: %+v", mode, s)
		}
		diff, e := ReadDiff(q)
		if e != nil {
			t.Fatal(e)
		}
		if diff.Added != 1 || diff.Deleted != 1 {
			t.Fatalf("%+v", diff)
		}
		text := ""
		for _, l := range diff.Lines {
			if l.Kind == "add" {
				text = l.Text
			}
		}
		value := "2"
		if mode == "working" {
			value = "3"
		}
		if !strings.Contains(text, value) {
			t.Fatal(text)
		}
	}
}
func TestBranchUsesMergeBase(t *testing.T) {
	t.Parallel()
	d := repo(t)
	run(t, d, "checkout", "-b", "feature")
	write(t, d, "feature.txt", "feature\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-m", "Feature")
	run(t, d, "checkout", "main")
	write(t, d, "main.txt", "main\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-m", "Main")
	run(t, d, "checkout", "feature")
	write(t, d, "dirty.txt", "dirty\n")
	q := Query{Repo: d, Mode: "branch", Base: "main", Path: "feature.txt"}
	s, e := Status(q)
	if e != nil {
		t.Fatal(e)
	}
	if len(s.Files) != 1 || s.Files[0].Path != "feature.txt" || s.Base == "" {
		t.Fatalf("%+v", s)
	}
	diff, e := ReadDiff(q)
	if e != nil || diff.Added != 1 {
		t.Fatalf("%+v %v", diff, e)
	}
}
func TestUnbornAndUntracked(t *testing.T) {
	t.Parallel()
	d := t.TempDir()
	run(t, d, "init", "-b", "main")
	write(t, d, "staged.txt", "staged\n")
	run(t, d, "add", ".")
	write(t, d, "untracked.txt", "new\n")
	s, e := Status(Query{Repo: d, Mode: "working"})
	if e != nil || len(s.Files) != 2 {
		t.Fatalf("%+v %v", s, e)
	}
	for _, p := range []string{"staged.txt", "untracked.txt"} {
		v, e := ReadDiff(Query{Repo: d, Mode: "working", Path: p})
		if e != nil || v.Added != 1 {
			t.Fatalf("%+v %v", v, e)
		}
	}
}
func TestUnstagedIncludesUntrackedWithoutStagedChanges(t *testing.T) {
	t.Parallel()
	d := repo(t)
	write(t, d, "hello.go", "package hello\n\nvar Value = 2\n")
	write(t, d, "new.txt", "new\n")
	s, err := Status(Query{Repo: d, Mode: "unstaged"})
	if err != nil || len(s.Files) != 2 {
		t.Fatalf("%+v %v", s, err)
	}
	for _, path := range []string{"hello.go", "new.txt"} {
		diff, err := ReadDiff(Query{Repo: d, Mode: "unstaged", Path: path})
		if err != nil || diff.Added == 0 {
			t.Fatalf("%s: %+v %v", path, diff, err)
		}
	}
}
func TestCommitComparisonUsesSelectedPairAndFirstParent(t *testing.T) {
	t.Parallel()
	d := repo(t)
	first := run(t, d, "rev-parse", "HEAD")
	write(t, d, "hello.go", "package hello\n\nvar Value = 2\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-m", "Second")
	second := run(t, d, "rev-parse", "HEAD")
	q := Query{Repo: d, Mode: "commit", Base: first, Head: second, Path: "hello.go"}
	s, err := Status(q)
	if err != nil || s.Base != first || s.Target != second || s.Head != second {
		t.Fatalf("%+v %v", s, err)
	}
	diff, err := ReadDiff(q)
	if err != nil || diff.Added != 1 || diff.Deleted != 1 {
		t.Fatalf("%+v %v", diff, err)
	}
	q.Base = ""
	diff, err = ReadDiff(q)
	if err != nil || diff.Added != 1 || diff.Deleted != 1 {
		t.Fatalf("first parent comparison: %+v %v", diff, err)
	}
	rootQuery := Query{Repo: d, Mode: "commit", Head: first, Path: "hello.go"}
	diff, err = ReadDiff(rootQuery)
	if err != nil || diff.Added != 3 {
		t.Fatalf("root commit comparison: %+v %v", diff, err)
	}
}
func TestRepositoryHistory(t *testing.T) {
	t.Parallel()
	d := repo(t)
	write(t, d, "hello.go", "package hello\n\nvar Value = 2\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-m", "Second")
	write(t, d, "hello.go", "package hello\n\nvar Value = 3\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-m", "Third")
	history, err := RepositoryHistory(d)
	if err != nil || len(history.Commits) != 3 || len(history.Refs) == 0 || history.Refs[0] != "main" {
		t.Fatalf("%+v %v", history, err)
	}
	commits := strings.Split(run(t, d, "rev-list", "-3", "HEAD"), "\n")
	wantSubjects := []string{"Third", "Second", "Initial"}
	for i, commit := range history.Commits {
		date := run(t, d, "show", "-s", "--format=%aI", commits[i])
		shortHash := run(t, d, "rev-parse", "--short=7", commits[i])
		if commit.Hash != commits[i] || commit.ShortHash != shortHash || commit.Subject != wantSubjects[i] || commit.Author != "Review Tests" || commit.Date != date {
			t.Fatalf("commit %d: %+v", i, commit)
		}
	}
}

func TestTextLineMayContainBinaryHeader(t *testing.T) {
	t.Parallel()
	d := repo(t)
	write(t, d, "hello.go", "Binary files are mentioned in this text.\n")
	diff, err := ReadDiff(Query{Repo: d, Mode: "working", Path: "hello.go"})
	if err != nil || diff.Binary {
		t.Fatalf("%+v %v", diff, err)
	}
}

func TestUntrackedEmptyAndTerminalNewlineFingerprints(t *testing.T) {
	t.Parallel()
	d := repo(t)
	write(t, d, "empty.txt", "")
	empty, err := ReadDiff(Query{Repo: d, Mode: "working", Path: "empty.txt"})
	if err != nil || empty.Hash == "" {
		t.Fatalf("%+v %v", empty, err)
	}
	emptyDisplay, err := agentGitDiff(d, "working", "", "", "empty.txt")
	if err != nil || !strings.Contains(emptyDisplay, "file is empty") {
		t.Fatalf("%s %v", emptyDisplay, err)
	}
	write(t, d, "line.txt", "content\n")
	withNewline, err := ReadDiff(Query{Repo: d, Mode: "working", Path: "line.txt"})
	if err != nil {
		t.Fatal(err)
	}
	write(t, d, "line.txt", "content")
	withoutNewline, err := ReadDiff(Query{Repo: d, Mode: "working", Path: "line.txt"})
	if err != nil || withoutNewline.Hash == withNewline.Hash {
		t.Fatalf("fingerprints: %q %q %v", withNewline.Hash, withoutNewline.Hash, err)
	}
	foundMarker := false
	for _, line := range withoutNewline.Lines {
		if line.Kind == "meta" && line.Text == "\\ No newline at end of file" {
			foundMarker = true
		}
	}
	if !foundMarker {
		t.Fatalf("missing newline marker: %+v", withoutNewline)
	}
	display, err := agentGitDiff(d, "working", "", "", "line.txt")
	if err != nil || !strings.Contains(display, "\\ No newline at end of file") {
		t.Fatalf("display: %s %v", display, err)
	}
}
func TestSpecialFilenamesAndBinary(t *testing.T) {
	t.Parallel()
	d := repo(t)
	paths := []string{"space name.txt", "odd\nname.txt", ":(glob)*.txt", "binary.bin", "empty"}
	for _, p := range paths {
		write(t, d, p, "hello\n")
	}
	write(t, d, "binary.bin", "\x00\x01")
	write(t, d, "empty", "")
	for _, p := range paths {
		v, e := ReadDiff(Query{Repo: d, Mode: "working", Path: p})
		if e != nil {
			t.Fatal(e)
		}
		if p == "binary.bin" && !v.Binary {
			t.Fatal("binary undetected")
		}
		if p == "empty" && v.Added != 0 {
			t.Fatal(v)
		}
	}
	run(t, d, "add", ".")
	run(t, d, "commit", "-m", "Files")
	write(t, d, ":(glob)*.txt", "different\n")
	v, e := ReadDiff(Query{Repo: d, Mode: "working", Path: ":(glob)*.txt"})
	if e != nil || v.Added != 1 {
		t.Fatalf("%+v %v", v, e)
	}
}
func TestDeletedAndSymlink(t *testing.T) {
	t.Parallel()
	d := repo(t)
	if e := os.Remove(filepath.Join(d, "hello.go")); e != nil {
		t.Fatal(e)
	}
	v, e := ReadDiff(Query{Repo: d, Mode: "working", Path: "hello.go"})
	if e != nil || v.Deleted != 3 {
		t.Fatalf("%+v %v", v, e)
	}
	outside := t.TempDir()
	write(t, outside, "secret", "secret contents")
	if e := os.Symlink(filepath.Join(outside, "secret"), filepath.Join(d, "link")); e != nil {
		t.Fatal(e)
	}
	v, e = ReadDiff(Query{Repo: d, Mode: "working", Path: "link"})
	if e != nil {
		t.Fatal(e)
	}
	for _, l := range v.Lines {
		if strings.Contains(l.Text, "secret contents") {
			t.Fatal("Followed symlink")
		}
	}
}
func TestRejectInvalidQueries(t *testing.T) {
	t.Parallel()
	d := repo(t)
	for _, q := range []Query{{Repo: d, Mode: "bad"}, {Repo: d, Mode: "branch", Base: "--output=x"}, {Repo: d, Mode: "branch", Base: "unknown"}, {Repo: d, Mode: "working", Path: "../../outside"}} {
		if _, e := ReadDiff(q); e == nil {
			t.Fatalf("Accepted %+v", q)
		}
	}
	if _, e := Status(Query{Repo: t.TempDir()}); e == nil {
		t.Fatal("Accepted non repo")
	}
}
func TestStoreRoundTripAndIsolation(t *testing.T) {
	t.Parallel()
	d := repo(t)
	s := &Store{Dir: t.TempDir()}
	q := Query{Repo: d, Mode: "working"}
	n := Notes{Summary: "Review", Comments: []Comment{{ID: "a", Path: "hello.go", Line: 3, Side: "new", Hash: "fingerprint", Body: "Please fix"}}, Viewed: map[string]string{"hello.go": "fingerprint"}}
	if e := s.Save(q, n); e != nil {
		t.Fatal(e)
	}
	loaded, e := s.Load(q)
	if e != nil || loaded.Summary != "Review" || loaded.Comments[0].Body != "Please fix" || loaded.Viewed["hello.go"] != "fingerprint" {
		t.Fatalf("%+v %v", loaded, e)
	}
	other, e := s.Load(Query{Repo: d, Mode: "staged"})
	if e != nil || len(other.Comments) != 0 {
		t.Fatal(other, e)
	}
	if e := s.Remember(d); e != nil {
		t.Fatal(e)
	}
	if s.Preferences().Repo != d {
		t.Fatal("Recent not saved")
	}
}

func TestCommitReviewNotesAreScopedByBothCommits(t *testing.T) {
	t.Parallel()
	d := repo(t)
	base := run(t, d, "rev-parse", "HEAD")
	write(t, d, "one.txt", "one\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-m", "One")
	first := run(t, d, "rev-parse", "HEAD")
	write(t, d, "two.txt", "two\n")
	run(t, d, "add", ".")
	run(t, d, "commit", "-m", "Two")
	second := run(t, d, "rev-parse", "HEAD")
	store := &Store{Dir: t.TempDir()}
	firstQuery := Query{Repo: d, Mode: "commit", Base: base, Head: first}
	secondQuery := Query{Repo: d, Mode: "commit", Base: base, Head: second}
	if err := store.Save(firstQuery, Notes{Summary: "first pair"}); err != nil {
		t.Fatal(err)
	}
	if err := store.Save(secondQuery, Notes{Summary: "second pair"}); err != nil {
		t.Fatal(err)
	}
	firstNotes, err := store.Load(firstQuery)
	if err != nil || firstNotes.Summary != "first pair" {
		t.Fatalf("%+v %v", firstNotes, err)
	}
	secondNotes, err := store.Load(secondQuery)
	if err != nil || secondNotes.Summary != "second pair" {
		t.Fatalf("%+v %v", secondNotes, err)
	}
}
func TestAPIRejectsForeignOrigin(t *testing.T) {
	t.Parallel()
	a := &API{Store: &Store{Dir: t.TempDir()}}
	r := httptest.NewRequest("POST", "http://localhost/api/preferences", strings.NewReader("{}"))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Origin", "https://evil.example")
	w := httptest.NewRecorder()
	a.ServeHTTP(w, r)
	if w.Code != http.StatusForbidden {
		t.Fatal(w.Code)
	}
}
func TestParseHunks(t *testing.T) {
	t.Parallel()
	v := Parse("diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -8,2 +8,2 @@\n same\n-old\n+new\n\\ No newline at end of file\n@@ -30,0 +31 @@\n+extra\n")
	if v.Added != 2 || v.Deleted != 1 || v.Lines[1].Old != 8 || v.Lines[3].New != 9 || v.Lines[6].New != 31 {
		t.Fatalf("%+v", v)
	}
}

func TestRenamedFileAndModePatch(t *testing.T) {
	t.Parallel()
	d := repo(t)
	name := "moved hello.go"
	run(t, d, "mv", "hello.go", name)
	run(t, d, "update-index", "--chmod=+x", name)
	q := Query{Repo: d, Mode: "staged", Path: name}
	status, err := Status(q)
	if err != nil || len(status.Files) != 1 {
		t.Fatalf("%+v %v", status, err)
	}
	if f := status.Files[0]; f.Path != name || f.PreviousPath != "hello.go" || f.Status != "R" {
		t.Fatal(f)
	}
	diff, err := ReadDiff(q)
	if err != nil {
		t.Fatal(err)
	}
	metadata := strings.Join(diff.Metadata, "\n")
	for _, field := range []string{"old mode 100644", "new mode 100755", "rename from hello.go", "rename to moved hello.go"} {
		if !strings.Contains(metadata, field) {
			t.Fatal(metadata)
		}
	}
}

func TestUnmergedDiff(t *testing.T) {
	t.Parallel()
	d := repo(t)
	run(t, d, "switch", "-c", "other")
	write(t, d, "hello.go", "other version\n")
	run(t, d, "commit", "-am", "Other")
	run(t, d, "switch", "main")
	write(t, d, "hello.go", "current version\n")
	run(t, d, "commit", "-am", "Current")
	if _, err := git(d, "merge", "other"); err == nil {
		t.Fatal("expected a conflicted merge")
	}
	q := Query{Repo: d, Mode: "unstaged", Path: "hello.go"}
	status, err := Status(q)
	if err != nil || len(status.Files) != 1 {
		t.Fatalf("%+v %v", status, err)
	}
	diff, err := ReadDiff(q)
	if err != nil {
		t.Fatal(err)
	}
	var patch strings.Builder
	for _, line := range diff.Lines {
		patch.WriteString(line.Text)
	}
	if !strings.Contains(patch.String(), "@@@") || !strings.Contains(patch.String(), "other version") {
		t.Fatalf("%+v", diff)
	}
}

func TestStatusIncludesNumstat(t *testing.T) {
	t.Parallel()
	d := repo(t)
	write(t, d, "hello.go", "package main\n\nfunc main() {\n\tprintln(1)\n\tprintln(2)\n}\n")
	write(t, d, "notes.txt", "line one\nline two\nline three")
	if err := os.WriteFile(filepath.Join(d, "blob.bin"), []byte{0, 1, 2, 3}, 0o600); err != nil {
		t.Fatal(err)
	}
	status, err := Status(Query{Repo: d, Mode: "working"})
	if err != nil {
		t.Fatal(err)
	}
	byPath := map[string]File{}
	for _, f := range status.Files {
		byPath[f.Path] = f
	}
	if f := byPath["hello.go"]; f.Added == 0 || f.Binary {
		t.Fatalf("expected tracked stats for hello.go, got %+v", f)
	}
	if f := byPath["notes.txt"]; f.Added != 3 || f.Deleted != 0 || f.Binary {
		t.Fatalf("expected 3 lines for untracked notes.txt, got %+v", f)
	}
	if f := byPath["blob.bin"]; !f.Binary || f.Added != 0 || f.Deleted != 0 {
		t.Fatalf("expected binary without counts for blob.bin, got %+v", f)
	}
}

func TestTurnComparisonIsIndependentOfLaterChanges(t *testing.T) {
	t.Parallel()
	d := repo(t)
	write(t, d, "personal.txt", "already here\n")
	before, err := CreateCheckpoint(d, "thread", "turn", "before")
	if err != nil {
		t.Fatal(err)
	}
	write(t, d, "hello.go", "updated during this turn\n")
	after, err := CreateCheckpoint(d, "thread", "turn", "after")
	if err != nil {
		t.Fatal(err)
	}
	write(t, d, "later.txt", "later\n")
	write(t, d, "hello.go", "another edit\n")
	q := Query{Repo: d, Mode: "turn", Base: before.Commit, Head: after.Commit, Path: "hello.go"}
	snapshot, err := Status(q)
	if err != nil || len(snapshot.Files) != 1 || snapshot.Files[0].Path != q.Path || snapshot.Files[0].Added != 1 {
		t.Fatalf("unexpected turn scope %+v, %v", snapshot, err)
	}
	diff, err := ReadDiff(q)
	if err != nil || diff.CanEdit {
		t.Fatalf("unexpected turn diff %+v, %v", diff, err)
	}
	for _, line := range diff.Lines {
		if line.Kind == "add" && line.Text == "updated during this turn" {
			return
		}
	}
	t.Fatalf("missing checkpoint contents in %+v", diff)
}
