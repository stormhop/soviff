package api

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestLargeExplorerMatchesGit(t *testing.T) {
	dir := repo(t)
	folder := testcli.PortableName("packages/[a]*")
	if err := os.MkdirAll(filepath.Join(dir, folder), 0755); err != nil {
		t.Fatal(err)
	}
	for i := range 320 {
		write(t, dir, fmt.Sprintf("%s/data-%d.txt", folder, i), "value\n")
	}
	run(t, dir, "add", "--", folder+"/data-11.txt")
	write(t, dir, folder+"/.gitignore", "data-1*.txt\n")
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	rows, err := explorerList(t.Context(), root, folder)
	if err != nil || len(rows) != 321 {
		t.Fatalf("rows: %d %v", len(rows), err)
	}
	for _, row := range rows {
		want := strings.HasPrefix(filepath.Base(row.Path), "data-1") && filepath.Base(row.Path) != "data-11.txt"
		if want != row.Ignored {
			t.Fatalf("incorrect ignore status for %s", row.Path)
		}
	}
}

func TestReviewReadsReuseCountsWithoutStaleFiles(t *testing.T) {
	dir := repo(t)
	a := &API{Store: &Store{Dir: t.TempDir()}}
	defer a.Close()
	q := Query{Repo: dir, Mode: "working"}
	for _, text := range []string{"one\n", "one\ntwo\n"} {
		write(t, dir, "fresh.txt", text)
		status, err := a.readReviewContext(t.Context(), "status", q)
		if err != nil {
			t.Fatal(err)
		}
		files := status.(Snapshot).Files
		if len(files) != 1 || files[0].Added != strings.Count(text, "\n") {
			t.Fatalf("status: %+v", files)
		}
		d := q
		d.Path = "fresh.txt"
		diff, err := a.readReviewContext(t.Context(), "diff", d)
		if err != nil || diff.(Diff).Added != files[0].Added {
			t.Fatalf("diff: %+v %v", diff, err)
		}
		publish, err := a.readReviewContext(t.Context(), "git/state", Query{Repo: dir})
		if err != nil || publish.(publishState).Unstaged[0].Added != files[0].Added {
			t.Fatalf("state: %+v %v", publish, err)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := a.readReviewContext(ctx, "status", q); err == nil {
		t.Fatal("canceled read completed")
	}
}

func TestStreamingSearchStopsAtResultLimit(t *testing.T) {
	dir := repo(t)
	write(t, dir, "many.txt", strings.Repeat("many\n", maxSearchMatches*6))
	rows, err := grepFiles(t.Context(), dir, ".", "many", fileSearchOptions{})
	if err != nil || len(rows) != maxSearchMatches+1 {
		t.Fatalf("search: %d %v", len(rows), err)
	}
}

func TestVisibleUntrackedCounts(t *testing.T) {
	dir := repo(t)
	for i := range 300 {
		write(t, dir, fmt.Sprintf("src/%d.txt", i), "one\ntwo")
	}
	write(t, dir, "src/image.bin", "one\x00two")
	a := &API{Store: &Store{Dir: t.TempDir()}}
	defer a.Close()
	result, err := a.handleGit(t.Context(), "state", Request{Query: Query{Repo: dir}, Action: "summary"})
	if err != nil {
		t.Fatal(err)
	}
	state := result.(publishState)
	if !state.DeferredCounts || len(state.Unstaged) != 301 || state.Unstaged[0].Added != 0 {
		t.Fatal("expected a lightweight change list")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	if err = os.Symlink("1.txt", filepath.Join(dir, "src/link")); err != nil {
		t.Fatal(err)
	}
	paths := []string{"src/1.txt", "src/image.bin", "src/link", "../external", ".git/config"}
	counts, err := fileLineCounts(t.Context(), root, paths)
	if err != nil || len(counts) != 2 || counts["src/1.txt"] != 2 || counts["src/image.bin"] != 0 {
		t.Fatalf("counts: %v %v", counts, err)
	}
	write(t, dir, "src/1.txt", "new\n")
	counts, err = fileLineCounts(t.Context(), root, paths)
	if err != nil || counts["src/1.txt"] != 1 {
		t.Fatalf("refresh: %v %v", counts, err)
	}
	if _, err = fileLineCounts(t.Context(), root, make([]string, 33)); err == nil {
		t.Fatal("oversized batch accepted")
	}
	full, err := a.readReview("git/state", Query{Repo: dir})
	if err != nil || full.(publishState).DeferredCounts || full.(publishState).Unstaged[0].Added != 2 {
		t.Fatal("full state used partial counts")
	}
}

func TestCatalogSnapshotDoesNotWaitForGit(t *testing.T) {
	dir := repo(t)
	db := &Store{Dir: t.TempDir()}
	h := NewHarness(db)
	defer h.Close()
	a := &API{Store: db, Harness: h}
	defer a.Close()
	if _, err := a.workspaceRoute("project/add", Request{Query: Query{Path: dir}}); err != nil {
		t.Fatal(err)
	}
	workspaces, err := h.db.Workspaces("")
	if err != nil || len(workspaces) != 1 {
		t.Fatalf("setup: %v %v", workspaces, err)
	}
	run(t, dir, "checkout", "-b", "background-refresh")
	old := workspaces[0]
	rows, err := a.workspaceRoute("workspaces/list", Request{WorkspaceID: old.ID, Action: "snapshot"})
	if err != nil || rows.([]model.Workspace)[0].Branch != old.Branch {
		t.Fatalf("expected saved branch: %v", err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := a.refreshCatalog(ctx, old.ID); err == nil {
		t.Fatal("canceled refresh ran")
	}
	if err := a.refreshCatalog(t.Context(), old.ID); err != nil {
		t.Fatal(err)
	}
	next, err := h.db.Workspace(old.ID)
	if err != nil || next.Branch != "background-refresh" {
		t.Fatalf("background refresh did not reconcile branch: %v %v", next, err)
	}
}

func TestSearchSnippetsUseBoundedUnicodeWindows(t *testing.T) {
	prefix := "  👩‍💻 abc "
	text := prefix + strings.Repeat("ж", 1000000)
	snippet := lineSnippets(text)
	s, start, end, col := snippet(len(prefix), len(prefix)+2)
	if !strings.HasPrefix(s, "👩‍💻 abc ж") || start != 10 || end != 11 || col != 11 {
		t.Fatalf("first: %q %d %d %d", s, start, end, col)
	}
	s, start, end, col = snippet(len(text)-2, len(text))
	if !strings.HasPrefix(s, "...") || len(s) > 60 || start != 27 || end != 28 || col != 1000010 {
		t.Fatalf("last: %q %d %d %d", s, start, end, col)
	}
}

func TestRipgrepKeepsOrderAndTruncatedPrefix(t *testing.T) {
	if _, err := exec.LookPath("rg"); err != nil {
		t.Skip("ripgrep unavailable")
	}
	dir := repo(t)
	for _, path := range []string{"c.txt", "a.txt", "b.txt"} {
		write(t, dir, path, "needle\nneedle needle\n")
	}
	rows, err := searchFiles(t.Context(), dir, ".", "needle", fileSearchOptions{})
	if err != nil || len(rows) != 9 || rows[0].Path != "a.txt" || rows[3].Path != "b.txt" ||
		rows[6].Path != "c.txt" || rows[1].Line != 2 || rows[1].Column >= rows[2].Column {
		t.Fatalf("unordered matches: %v %v", rows, err)
	}
	write(t, dir, "b.txt", strings.Repeat("needle\n", maxSearchMatches))
	rows, err = searchFiles(t.Context(), dir, ".", "needle", fileSearchOptions{})
	if err != nil || len(rows) != maxSearchMatches+1 || rows[0].Path != "a.txt" || rows[maxSearchMatches].Path != "b.txt" {
		t.Fatalf("unexpected truncated results: %d %v", len(rows), err)
	}
}

func TestDelayedNavigationDoesNotReplaceNewerProject(t *testing.T) {
	a := &API{Store: &Store{Dir: t.TempDir()}}
	defer a.Close()
	first, second := repo(t), repo(t)
	if err := a.rememberProject(second, 12); err != nil {
		t.Fatal(err)
	}
	if err := a.rememberProject(first, 11); err != nil {
		t.Fatal(err)
	}
	if p := a.Store.Preferences(); p.Repo != second || len(p.Recent) != 1 {
		t.Fatalf("out-of-order navigation: %+v", p)
	}
}

func TestConditionalEditorRefresh(t *testing.T) {
	dir := repo(t)
	s := &Store{Dir: t.TempDir()}
	h := NewHarness(s)
	defer h.Close()
	a := &API{Store: s, Harness: h}
	defer a.Close()
	if _, err := a.workspaceRoute("project/add", Request{Query: Query{Path: dir}}); err != nil {
		t.Fatal(err)
	}
	workspaces, err := h.db.Workspaces("")
	if err != nil || len(workspaces) != 1 {
		t.Fatalf("setup: %v %v", workspaces, err)
	}
	r := Request{WorkspaceID: workspaces[0].ID, Query: Query{Path: "hello.go"}}
	read := func() any {
		t.Helper()
		value, err := a.sidebarRoute(t.Context(), "fs/read", r)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	r.ExpectedMtime = read().(editorFile).Mtime
	if value := read(); value != nil {
		t.Fatal("unchanged document returned its contents")
	}
	write(t, dir, r.Path, "external change")
	if value := read(); value == nil || value.(editorFile).Content != "external change" {
		t.Fatal("changed document was not returned")
	}
	r.Path = "../outside"
	if _, err := a.sidebarRoute(t.Context(), "fs/read", r); err == nil {
		t.Fatal("conditional read accepted an external path")
	}
}
