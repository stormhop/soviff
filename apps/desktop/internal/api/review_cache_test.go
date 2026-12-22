package api

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestReviewCacheFollowsRepositoryChanges(t *testing.T) {
	dir := repo(t)
	a := &API{Store: &Store{Dir: t.TempDir()}}
	defer a.Close()
	query := Query{Repo: dir, Mode: "working", Path: "hello.go"}
	read := func(route string) any {
		t.Helper()
		value, err := a.readReview(route, query)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	write(t, dir, query.Path, "first edit\n")
	first := read("diff").(Diff)
	write(t, dir, query.Path, "other edit\n")
	if read("diff").(Diff).Hash == first.Hash {
		t.Fatal("cached diff ignored edit")
	}
	run(t, dir, "branch", "another")
	if !slices.Contains(read("status").(Snapshot).Branches, "another") {
		t.Fatal("cached branch list")
	}
	query.Mode = "staged"
	if len(read("status").(Snapshot).Files) != 0 {
		t.Fatal("unexpected staging")
	}
	run(t, dir, "add", query.Path)
	if len(read("status").(Snapshot).Files) != 1 {
		t.Fatal("cached staging")
	}
	run(t, dir, "config", "user.name", "New Author")
	if author := read("git/state").(publishState).Author; !strings.HasPrefix(author, "New Author <") {
		t.Fatalf("cached author %q", author)
	}
}

func TestModifiedFileDiffMatchesFullReview(t *testing.T) {
	dir := repo(t)
	name := "src/[test] файл.go"
	write(t, dir, name, "old\n")
	run(t, dir, "add", "--", name)
	run(t, dir, "commit", "-m", "Nested file")
	write(t, dir, name, "staged\n")
	run(t, dir, "add", "--", name)
	write(t, dir, name, "unstaged\n")
	for _, mode := range []string{"", "working", "staged", "unstaged"} {
		q := Query{Repo: dir, Mode: mode, Path: name}
		want, err := ReadDiff(q)
		if err != nil {
			t.Fatal(err)
		}
		got, ok := modifiedFileDiff(t.Context(), q)
		if !ok || !reflect.DeepEqual(got, want) {
			t.Fatalf("%q: got %+v, want %+v", mode, got, want)
		}
	}
	write(t, dir, name, "binary\x00content")
	q := Query{Repo: dir, Mode: "working", Path: name}
	if got, ok := modifiedFileDiff(t.Context(), q); !ok || !got.Binary || got.CanEdit {
		t.Fatalf("binary: %+v %v", got, ok)
	}
	for _, path := range []string{"src", "missing.txt", "../test", ".git/config"} {
		q.Path = path
		if _, ok := modifiedFileDiff(t.Context(), q); ok {
			t.Fatalf("unexpected single-file result for %q", path)
		}
	}
}

func TestReviewUsesFullComparisonForRenamesAndConflicts(t *testing.T) {
	a := &API{Store: &Store{Dir: t.TempDir()}}
	defer a.Close()
	dir := repo(t)
	run(t, dir, "mv", "hello.go", "moved.go")
	rename := Query{Repo: dir, Mode: "staged", Path: "moved.go"}
	conflict := repo(t)
	run(t, conflict, "switch", "-c", "side")
	write(t, conflict, "hello.go", "side\n")
	run(t, conflict, "commit", "-am", "Side")
	run(t, conflict, "switch", "main")
	write(t, conflict, "hello.go", "main\n")
	run(t, conflict, "commit", "-am", "Main")
	if _, err := git(conflict, "merge", "side"); err == nil {
		t.Fatal("expected a conflicted merge")
	}
	for _, q := range []Query{rename, {Repo: conflict, Mode: "unstaged", Path: "hello.go"}} {
		if _, ok := modifiedFileDiff(t.Context(), q); ok {
			t.Fatalf("expected full comparison for %+v", q)
		}
		want, err := ReadDiff(q)
		if err != nil {
			t.Fatal(err)
		}
		got, err := a.readReview("diff", q)
		if err != nil || !reflect.DeepEqual(got, want) {
			t.Fatalf("%v: got %+v, want %+v", err, got, want)
		}
	}
}

func TestUntrackedCountsReuseOnlyUnchangedFiles(t *testing.T) {
	cache := untrackedCounts{map[string]fileStamp{}, map[string]File{}}
	current := map[string]fileStamp{}
	for _, p := range []string{"dir/child", "dir/deep/child", "dir2/other", "same", "touched", "gone", "edited"} {
		cache.files[p] = File{Path: p, Added: 4}
		cache.stamps[p] = fileStamp{size: 4, modified: 1}
		current[p] = cache.stamps[p]
	}
	delete(current, "gone")
	current["edited"] = fileStamp{size: 4, modified: 2}
	got := cache.reuse(current, []string{"dir", "touched"})
	if len(got) != 2 || got["same"].Added != 4 || got["dir2/other"].Added != 4 {
		t.Fatalf("reused stale counts: %+v", got)
	}
	if len(cache.reuse(current, []string{"."})) != 0 {
		t.Fatal("unknown change must invalidate all counts")
	}
	delete(got, "same")
	if cache.files["same"].Added != 4 {
		t.Fatal("cached map was modified")
	}
}

func TestGitStateReadsWhileFilesKeepChanging(t *testing.T) {
	dir := repo(t)
	root, err := Root(dir)
	if err != nil {
		t.Fatal(err)
	}
	if root, err = filepath.EvalSymlinks(root); err != nil {
		t.Fatal(err)
	}
	a := &API{}
	defer a.Close()
	replace := func(name, content string) {
		temp := filepath.Join(filepath.Dir(root), name+".next")
		if os.WriteFile(temp, []byte(content), 0600) == nil {
			_ = os.Rename(temp, filepath.Join(root, name))
		}
	}
	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		for i := 0; ; i++ {
			select {
			case <-stop:
				return
			default:
				replace("hello.go", strings.Repeat("line\n", i%50+1))
				replace("new.txt", strings.Repeat("line\n", i%30+1))
				time.Sleep(time.Millisecond)
			}
		}
	}()
	for range 8 {
		data, err := a.readReview("git/state", Query{Repo: root})
		if err != nil {
			close(stop)
			<-done
			t.Fatalf("state unavailable during file writes: %v", err)
		}
		if state := data.(publishState); len(state.Unstaged) == 0 || state.Head == "" {
			t.Errorf("incomplete state: %+v", state)
		}
	}
	close(stop)
	<-done
	write(t, root, "new.txt", "a\nb\nc\n")
	data, err := a.readReview("git/state", Query{Repo: root})
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range data.(publishState).Unstaged {
		if file.Path == "new.txt" && file.Added != 3 {
			t.Fatalf("stale count remained after writes stopped: %+v", file)
		}
	}
}

func TestCheckoutVersionTracksIndexAndBranchOnly(t *testing.T) {
	dir := repo(t)
	read := func() reviewInputs {
		t.Helper()
		v, err := readReviewInputs(dir, true)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	before := read()
	write(t, dir, "hello.go", "worktree edit\n")
	edited := read()
	if edited.checkout != before.checkout || edited.version == before.version {
		t.Fatal("a worktree edit must change only the full version")
	}
	run(t, dir, "add", "hello.go")
	staged := read()
	if staged.checkout == edited.checkout {
		t.Fatal("staging did not change the checkout version")
	}
	run(t, dir, "switch", "-c", "other")
	if read().checkout == staged.checkout {
		t.Fatal("switching branches did not change the checkout version")
	}
}

func TestInterruptedGitReadCanBeRetried(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("signals are not reported on Windows")
	}
	killed := exec.Command("/bin/sh", "-c", "kill -KILL $$").Run()
	if got := errorCode(interruptedReadError(gitExecError{err: killed})); got != "git_checkout_changed" {
		t.Fatalf("interrupted read code = %q", got)
	}
	failed := exec.Command("/bin/sh", "-c", "exit 128").Run()
	if got := interruptedReadError(gitExecError{err: failed}); errorCode(got) != "" {
		t.Fatalf("ordinary Git failure was hidden: %v", got)
	}
	if err := errors.New("other"); interruptedReadError(err) != err {
		t.Fatal("unrelated error changed")
	}
}
