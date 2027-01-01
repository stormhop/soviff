package api

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/remote"
)

func mobileFixture(t *testing.T) (*API, string, string) {
	t.Helper()
	root := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	t.Cleanup(h.Close)
	if err := h.db.AddProject(model.Project{ID: "p", Path: root, DisplayName: "Demo"}); err != nil {
		t.Fatal(err)
	}
	ws, err := h.db.Workspaces("p")
	if err != nil || len(ws) != 1 {
		t.Fatal(err)
	}
	return &API{Harness: h, Store: h.store}, root, ws[0].ID
}
func TestMobileGitLifecycle(t *testing.T) {
	a, root, id := mobileFixture(t)
	target := t.TempDir()
	run(t, target, "init", "--bare")
	run(t, root, "remote", "add", "origin", target)
	write(t, root, "hello.go", "first\nsecond\n")
	view := func(kind, mode, version string) any {
		t.Helper()
		value, err := a.RemoteView(t.Context(), "p", remote.View{Kind: kind, Mode: mode, Workspace: id, Path: "hello.go", Version: version})
		if err != nil {
			t.Fatal(kind, err)
		}
		return value
	}
	refresh := func() mobileChanges { return view("changes", "", "").(mobileChanges) }
	state := refresh()
	apply := func(action, mode, hash, text, want string) {
		t.Helper()
		result := a.ExecuteRemote(t.Context(), "p", remote.Command{Workspace: id, Path: "hello.go", Mode: mode, Text: text, Action: action, Version: state.Version, Branch: state.Branch, Hash: hash, Remote: "origin", Line: 1})
		if result.State != want {
			t.Fatal(action, result.State, want)
		}
	}
	file := view("file", "", state.Version).(map[string]any)
	if file["text"] != "first\nsecond\n" {
		t.Fatal(file)
	}
	apply("save", "", file["hash"].(string), "mobile\n", "applied")
	state = refresh()
	preview := func(mode string) string {
		t.Helper()
		v := view("diff", mode, state.Version).(map[string]any)
		hash, ok := v["hash"].(string)
		if !ok {
			t.Fatal(mode, v)
		}
		return hash
	}
	hash := preview("unstaged")
	apply("note", "unstaged", hash, "Review this", "applied")
	if notes, err := a.Harness.DB().DiffComments(id, "diff:unstaged"); err != nil || len(notes) != 1 || notes[0].Body != "Review this" {
		t.Fatal(err, notes)
	}
	apply("stage", "unstaged", hash, "", "applied")
	state = refresh()
	apply("unstage", "staged", preview("staged"), "", "applied")
	state = refresh()
	apply("stage", "unstaged", preview("unstaged"), "", "applied")
	state = refresh()
	write(t, root, "other.txt", "another\n")
	apply("commit", "", "", "test commit", "workspaceChanged")
	state = refresh()
	apply("commit", "", "", "test commit", "applied")
	state = refresh()
	apply("push", "", "", "", "applied")
	if run(t, target, "rev-parse", "refs/heads/"+state.Branch) != run(t, root, "rev-parse", "HEAD") {
		t.Fatal("remote head")
	}
}

func TestMobileWorkspaceGuards(t *testing.T) {
	a, root, id := mobileFixture(t)
	outside := t.TempDir()
	write(t, outside, "secret", "private")
	if err := os.Symlink(outside, filepath.Join(root, "link")); err != nil {
		t.Log(err)
	}
	write(t, root, "large.txt", strings.Repeat("фрагмент🙂\n", 21000))
	write(t, root, "opaque.bin", "x\x00y")
	write(t, root, ".gitignore", "hidden\n")
	write(t, root, "hidden", "do not read")
	read := func(v remote.View) (any, error) { v.Workspace = id; return a.RemoteView(t.Context(), "p", v) }
	refresh := func() mobileChanges {
		v, err := read(remote.View{Kind: "changes"})
		if err != nil {
			t.Fatal(err)
		}
		return v.(mobileChanges)
	}
	state := refresh()
	for _, path := range []string{"../secret", "link/secret", ".git/config", filepath.Join(outside, "secret"), "hidden", "file:stream", "..\\secret"} {
		if _, err := read(remote.View{Kind: "file", Path: path, Version: state.Version}); err == nil {
			t.Fatal("unsafe path", path)
		}
	}
	if _, err := a.RemoteView(t.Context(), "other", remote.View{Kind: "changes", Workspace: id}); err == nil {
		t.Fatal("foreign workspace")
	}
	page := func(v remote.View) map[string]any {
		t.Helper()
		v.Version = state.Version
		res, err := read(v)
		if err != nil {
			t.Fatal(err)
		}
		return res.(map[string]any)
	}
	if v := page(remote.View{Kind: "file", Path: "opaque.bin"}); v["binary"] != true || v["text"] != nil {
		t.Fatal(v)
	}
	v := remote.View{Kind: "file", Path: "large.txt"}
	var b strings.Builder
	for {
		r := page(v)
		b.WriteString(r["text"].(string))
		v.Offset = r["next"].(int)
		v.Hash = r["hash"].(string)
		if v.Offset == 0 {
			break
		}
	}
	if b.String() != strings.Repeat("фрагмент🙂\n", 21000) {
		t.Fatal("partial text mismatch")
	}
	r := page(remote.View{Kind: "diff", Path: "large.txt", Mode: "unstaged"})
	if r["next"] != 160 {
		t.Fatal("diff not paged")
	}
	file := page(remote.View{Kind: "file", Path: "hello.go"})
	save := remote.Command{Workspace: id, Action: "save", Path: "hello.go", Hash: file["hash"].(string), Version: state.Version, Branch: state.Branch, Text: "mobile"}
	write(t, root, "hello.go", "desktop")
	if a.ExecuteRemote(t.Context(), "p", save).State != "workspaceChanged" {
		t.Fatal("overwrote concurrent edit")
	}
	state = refresh()
	save.Hash = page(remote.View{Kind: "file", Path: "hello.go"})["hash"].(string)
	save.Version = state.Version
	run(t, root, "checkout", "-b", "changed")
	if a.ExecuteRemote(t.Context(), "p", save).State != "workspaceChanged" {
		t.Fatal("accepted changed branch")
	}
}

func TestMobileGitChangedTarget(t *testing.T) {
	a, root, id := mobileFixture(t)
	target := t.TempDir()
	run(t, target, "init", "--bare")
	run(t, root, "remote", "add", "origin", target)
	state := func() mobileChanges {
		t.Helper()
		v, err := a.RemoteView(t.Context(), "p", remote.View{Kind: "changes", Workspace: id})
		if err != nil {
			t.Fatal(err)
		}
		return v.(mobileChanges)
	}
	before := state()
	c := remote.Command{Action: "push", Workspace: id, Remote: "origin", Version: before.Version, Branch: before.Branch}
	replacement := t.TempDir()
	run(t, replacement, "init", "--bare")
	run(t, root, "remote", "set-url", "origin", replacement)
	if a.ExecuteRemote(t.Context(), "p", c).State != "workspaceChanged" {
		t.Fatal("push accepted a different destination")
	}
	if run(t, replacement, "for-each-ref") != "" {
		t.Fatal("pushed without confirmation")
	}
	write(t, root, "hello.go", "reviewed\n")
	before = state()
	run(t, root, "add", "hello.go")
	c.Action = "commit"
	c.Text = "should not commit"
	c.Version = before.Version
	if a.ExecuteRemote(t.Context(), "p", c).State != "workspaceChanged" || run(t, root, "rev-parse", "HEAD") != before.Head {
		t.Fatal("changed index accepted")
	}
}
