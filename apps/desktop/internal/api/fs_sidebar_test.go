package api

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestSidebarRenameCaseAndDuplicateLinks(t *testing.T) {
	r := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	project, err := a.workspaceRoute("project/add", Request{Query: Query{Path: r}})
	if err != nil {
		t.Fatal(err)
	}
	workspaces, err := h.workspaceList(project.(model.Project).ID)
	if err != nil {
		t.Fatal(err)
	}
	call := func(route, path, name string) error {
		_, err := a.sidebarRoute(t.Context(), route, Request{WorkspaceID: workspaces[0].ID, Name: name, Query: Query{Path: path}})
		return err
	}
	names := func() map[string]bool {
		entries, err := os.ReadDir(r)
		if err != nil {
			t.Fatal(err)
		}
		found := map[string]bool{}
		for _, entry := range entries {
			found[entry.Name()] = true
		}
		return found
	}
	if err := call("fs/rename", "hello.go", "Hello.go"); err != nil {
		t.Fatal(err)
	}
	if found := names(); !found["Hello.go"] || found["hello.go"] {
		t.Fatal(found)
	}
	write(t, r, "other.go", "other\n")
	if call("fs/rename", "other.go", "Hello.go") == nil {
		t.Fatal("overwrote another file")
	}
	if runtime.GOOS == "windows" {
		return
	}
	write(t, r, "src/a.txt", "a")
	if err := os.Symlink("a.txt", filepath.Join(r, "src", "link")); err != nil {
		t.Fatal(err)
	}
	if err := call("fs/duplicate", "src", "copy"); err != nil {
		t.Fatal(err)
	}
	if target, err := os.Readlink(filepath.Join(r, "copy", "link")); err != nil || target != "a.txt" {
		t.Fatal(target, err)
	}
	if out, err := exec.Command("mkfifo", filepath.Join(r, "src", "pipe")).CombinedOutput(); err != nil {
		t.Fatal(string(out), err)
	}
	if call("fs/duplicate", "src", "broken") == nil {
		t.Fatal("duplicated a pipe")
	}
	if names()["broken"] {
		t.Fatal("left a partial copy")
	}
}

func TestSidebarSearchCoversHiddenAndUnreadableFiles(t *testing.T) {
	r := repo(t)
	write(t, r, ".github/ci.yml", "needle 1\n")
	write(t, r, "visible.txt", "needle 22\n")
	write(t, r, ".git/needle.txt", "needle 3\n")
	check := func(search string, find func(fileSearchOptions, string) ([]fileMatch, error)) {
		t.Helper()
		for query, regex := range map[string]bool{"needle": false, `needle \d+`: true} {
			rows, err := find(fileSearchOptions{Regex: regex}, query)
			if err != nil || len(rows) != 2 || rows[0].Path != ".github/ci.yml" || rows[1].Path != "visible.txt" {
				t.Fatalf("%s %q: %+v %v", search, query, rows, err)
			}
		}
	}
	check("git", func(opts fileSearchOptions, query string) ([]fileMatch, error) {
		return grepFiles(t.Context(), r, ".", query, opts)
	})
	if _, err := exec.LookPath("rg"); err != nil {
		t.Skip("ripgrep is not installed")
	}
	if runtime.GOOS != "windows" {
		if err := os.Chmod(filepath.Join(r, "hello.go"), 0); err != nil {
			t.Fatal(err)
		}
	}
	check("rg", func(opts fileSearchOptions, query string) ([]fileMatch, error) {
		return searchFiles(t.Context(), r, ".", query, opts)
	})
	if _, err := searchFiles(t.Context(), r, ".", "(", fileSearchOptions{Regex: true}); err == nil {
		t.Fatal("accepted an invalid pattern")
	}
}
