package api

import (
	"context"
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestSubmoduleChangesAndEditor(t *testing.T) {
	h, p := stageFourFixture(t)
	a := API{Harness: h, Store: h.store}
	workspaces, err := h.workspaceList(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	ws := workspaces[0]
	path := testcli.PortableName("deps/lib:core")
	run(t, p.Path, "-c", "protocol.file.allow=always", "submodule", "add", repo(t), path)
	run(t, p.Path, "commit", "-m", "Add library")
	nested := filepath.Join(p.Path, path)
	read := func(entity, name string) map[string]editorFile {
		t.Helper()
		r := Request{EntityID: entity}
		r.Path = name
		v, err := a.editorDiff(context.Background(), ws, "diff/section", r)
		if err != nil {
			t.Fatal(err)
		}
		return v.(map[string]editorFile)
	}
	write(t, nested, "hello.go", "edited library\n")
	files, err := comparisonFiles(p.Path, nil, "unstaged")
	if err != nil || len(files) != 1 || !files[0].Submodule {
		t.Fatal(files, err)
	}
	changes, err := submoduleChanges(p.Path, path, "unstaged")
	if err != nil || len(changes) != 1 || changes[0].Scope != "diff:unstaged" {
		t.Fatal(changes, err)
	}
	prefix := "diff:submodule:" + url.QueryEscape(path) + ":"
	scope := prefix + changes[0].Scope
	snapshot := read(scope, path+"/hello.go")
	if snapshot["modified"].Content != "edited library\n" || snapshot["modified"].Mtime == "" || snapshot["original"].Content == snapshot["modified"].Content {
		t.Fatal(snapshot)
	}
	parent := read("diff:unstaged", path)
	if !parent["original"].Gitlink || !parent["modified"].Gitlink || !strings.Contains(parent["modified"].Content, "-dirty") {
		t.Fatal(parent)
	}
	run(t, nested, "add", "hello.go")
	staged, err := submoduleChanges(p.Path, path, "unstaged")
	if err != nil || len(staged) != 1 || staged[0].Scope != "diff:staged" {
		t.Fatal(staged, err)
	}
	run(t, nested, "-c", "user.name=Review", "-c", "user.email=test@example.invalid", "commit", "-m", "Library changes")
	run(t, p.Path, "add", "--", path)
	committed, err := submoduleChanges(p.Path, path, "staged")
	if err != nil || len(committed) != 1 || !strings.HasPrefix(committed[0].Scope, "diff:range:") {
		t.Fatal(committed, err)
	}
	moved := read(prefix+committed[0].Scope, path+"/hello.go")
	if moved["original"].Content == moved["modified"].Content || moved["modified"].Content != "edited library\n" {
		t.Fatal(moved)
	}
	if _, err := submoduleChanges(p.Path, "..", "staged"); err == nil {
		t.Fatal("untracked parent accepted")
	}

	write(t, nested, "hello.go", "staged line\n")
	run(t, nested, "add", "hello.go")
	write(t, nested, "hello.go", "staged line\nunstaged line\n")
	both, err := submoduleChanges(p.Path, path, "unstaged")
	if err != nil || len(both) != 2 {
		t.Fatalf("expected both unstaged and staged entries, got %+v (err=%v)", both, err)
	}
	run(t, nested, "-c", "user.name=Review", "-c", "user.email=test@example.invalid", "commit", "-am", "Second library change")
	if _, err := updateListedIndexPaths(context.Background(), p.Path, false, []string{path}); err != nil {
		t.Fatalf("staging submodule failed: %v", err)
	}
}
