package api

import (
	"slices"
	"strings"
	"testing"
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
