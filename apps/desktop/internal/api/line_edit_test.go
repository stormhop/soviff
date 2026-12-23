package api

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func beginTestEdit(t *testing.T, api *API, q Query, start, end int, inWorkflow bool) (Request, lineEditPreview) {
	t.Helper()
	var d Diff
	var err error
	if inWorkflow {
		d, err = IndexPreview(q)
	} else {
		d, err = ReadDiff(q)
	}
	if err != nil || !d.CanEdit {
		t.Fatalf("editable preview: %v, %v", d.CanEdit, err)
	}
	req := Request{Query: q, GitAction: GitAction{Hash: d.Hash}, LineEdit: LineEdit{Start: start, End: end, IndexPreview: inWorkflow}}
	var p lineEditPreview
	if code, msg := publishRequest(t, api, "edit-preview", req, &p); code != 200 {
		t.Fatal(msg)
	}
	req.ExpectedHead, req.ExpectedIndex, req.ExpectedBranch = &p.ExpectedHead, &p.ExpectedIndex, &p.ExpectedBranch
	req.FileHash = p.FileHash
	return req, p
}

func TestLineEditPreservesFileAndStage(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	path := filepath.Join(dir, "run.sh")
	q := Query{Repo: dir, Mode: "working", Path: "run.sh"}
	write(t, dir, "run.sh", "\uFEFFfirst\r\nsecond\r\nlast")
	if err := os.Chmod(path, 0755); err != nil {
		t.Fatal(err)
	}
	write(t, dir, "included", "existing staged file")
	run(t, dir, "add", "included")
	tree := run(t, dir, "write-tree")
	api := &API{}
	req, p := beginTestEdit(t, api, q, 1, 2, false)
	if p.Text != "first\nsecond" {
		t.Fatal(p.Text)
	}
	text := "new first\nnew second\nnew third"
	req.Replacement = &text
	if code, msg := publishRequest(t, api, "edit", req, nil); code != 200 {
		t.Fatal(msg)
	}
	info, err := os.Stat(path)
	if err != nil || runtime.GOOS != "windows" && info.Mode().Perm() != 0755 {
		t.Fatal(info, err)
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) != "\uFEFFnew first\r\nnew second\r\nnew third\r\nlast" || run(t, dir, "write-tree") != tree {
		t.Fatal(string(data), err)
	}
	q.Mode = "unstaged"
	req, _ = beginTestEdit(t, api, q, 4, 4, true)
	text = "tail one\ntail two"
	req.Replacement = &text
	if code, msg := publishRequest(t, api, "edit", req, nil); code != 200 {
		t.Fatal(msg)
	}
	data, _ = os.ReadFile(path)
	if !strings.HasSuffix(string(data), "new third\r\ntail one\r\ntail two") {
		t.Fatalf("lost EOL at EOF: %q", data)
	}
	req, _ = beginTestEdit(t, api, q, 2, 3, true)
	text = ""
	req.Replacement = &text
	req.KeepBlankLine = true
	if code, msg := publishRequest(t, api, "edit", req, nil); code != 200 {
		t.Fatal(msg)
	}
	data, _ = os.ReadFile(path)
	if string(data) != "\uFEFFnew first\r\n\r\ntail one\r\ntail two" {
		t.Fatalf("blank-line edit: %q", data)
	}
	req, _ = beginTestEdit(t, api, q, 2, 2, true)
	req.Replacement = &text
	if code, msg := publishRequest(t, api, "edit", req, nil); code != 200 {
		t.Fatal(msg)
	}
	data, _ = os.ReadFile(path)
	if string(data) != "\uFEFFnew first\r\ntail one\r\ntail two" {
		t.Fatalf("line deletion: %q", data)
	}
}

func TestLineEditTargetsReviewedWorkingRange(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	q := Query{Repo: dir, Mode: "unstaged", Path: "lines.txt"}
	write(t, dir, q.Path, "a\nb\nc\nd\n")
	run(t, dir, "add", q.Path)
	run(t, dir, "commit", "-m", "Baseline")
	write(t, dir, q.Path, "A staged\nb\nc\nd\n")
	run(t, dir, "add", q.Path)
	write(t, dir, q.Path, "A staged\nB agent\nC unrelated\nd\n")
	api := &API{}
	req, p := beginTestEdit(t, api, q, 2, 2, true)
	if p.Text != "B agent" {
		t.Fatal(p.Text)
	}
	text := "B reviewed"
	req.Replacement, req.Stage = &text, true
	var result lineEditResult
	if code, msg := publishRequest(t, api, "edit", req, &result); code != 200 || !result.Saved || !result.Staged {
		t.Fatal(msg)
	}
	if staged := run(t, dir, "show", ":lines.txt"); staged != "A staged\nB reviewed\nc\nd" {
		t.Fatal(staged)
	}
	if data, _ := os.ReadFile(filepath.Join(dir, q.Path)); string(data) != "A staged\nB reviewed\nC unrelated\nd\n" {
		t.Fatal(string(data))
	}
	if code, _ := publishRequest(t, api, "edit", req, nil); code == 200 {
		t.Fatal("replayed a stale edit")
	}
}

func TestLineEditRejectsStaleAndReadOnlySelections(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	api := &API{}
	q := Query{Repo: dir, Mode: "working", Path: "hello.go"}
	write(t, dir, q.Path, "local edit\n")
	req, _ := beginTestEdit(t, api, q, 1, 1, false)
	next := "review edit"
	req.Replacement = &next
	write(t, dir, q.Path, "another editor\n")
	tree := run(t, dir, "write-tree")
	if code, _ := publishRequest(t, api, "edit", req, nil); code == 200 {
		t.Fatal("overwrote an external file change")
	}
	for _, mode := range []string{"staged", "commit", "branch"} {
		req.Mode = mode
		if code, _ := publishRequest(t, api, "edit-preview", req, nil); code == 200 {
			t.Fatal("editable read-only comparison", mode)
		}
	}
	req, _ = beginTestEdit(t, api, q, 1, 1, false)
	req.Replacement = &next
	write(t, dir, "concurrent.txt", "external staged change\n")
	run(t, dir, "add", "concurrent.txt")
	if code, _ := publishRequest(t, api, "edit", req, nil); code == 200 {
		t.Fatal("accepted a changed index")
	}
	data, _ := os.ReadFile(filepath.Join(dir, q.Path))
	if string(data) != "another editor\n" || run(t, dir, "write-tree") == tree {
		t.Fatal("lost external change")
	}

	outside := filepath.Join(t.TempDir(), "outside")
	if err := os.WriteFile(outside, []byte("outside"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "link")); err != nil {
		t.Fatal(err)
	}
	q.Path = "link"
	d, err := ReadDiff(q)
	if err != nil || d.CanEdit {
		t.Fatal("editable symlink", err)
	}
	req.Query, req.Hash = q, d.Hash
	if code, _ := publishRequest(t, api, "edit-preview", req, nil); code == 200 {
		t.Fatal("followed an untracked symlink")
	}
}

func TestLineEditSavedWhenSelectionCannotBeStaged(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	api := &API{}
	q := Query{Repo: dir, Mode: "working", Path: "hello.go"}
	write(t, dir, q.Path, "start\none old line\nend\n")
	run(t, dir, "add", q.Path)
	run(t, dir, "commit", "-m", "Baseline")
	write(t, dir, q.Path, "start\nfirst working\nsecond working\nend\n")
	req, _ := beginTestEdit(t, api, q, 2, 2, false)
	value := "first reviewed"
	req.Replacement, req.Stage = &value, true
	before := run(t, dir, "write-tree")
	var result lineEditResult
	if status, msg := publishRequest(t, api, "edit", req, &result); status != 200 || !result.Saved || result.Staged || !strings.Contains(result.Message, "not staged") {
		t.Fatal(msg)
	}
	if data, _ := os.ReadFile(filepath.Join(dir, q.Path)); string(data) != "start\nfirst reviewed\nsecond working\nend\n" || run(t, dir, "write-tree") != before {
		t.Fatal("working file or index was updated incorrectly")
	}
}
