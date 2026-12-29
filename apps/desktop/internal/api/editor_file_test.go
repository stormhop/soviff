package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestEditorFileFormatsAndConflict(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	a := &API{}
	for _, tc := range []struct {
		name, data, encoding, content, eol string
		binary                             bool
	}{
		{"source", "a\r\nb", "utf-8", "a\r\nb", "CRLF", false},
		{"bom", "\ufeffa\n", "utf-8-bom", "a\n", "LF", false},
		{"le", "\xff\xfea\x00", "utf-16le", "a", "LF", false},
		{"be", "\xfe\xff\x00a", "utf-16be", "a", "LF", false},
		{"image", "\x00\xff", "base64", "AP8=", "LF", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := root.WriteFile(tc.name, []byte(tc.data), 0755); err != nil {
				t.Fatal(err)
			}
			f, err := readEditorFile(root, tc.name)
			if err != nil || f.Content != tc.content || f.EOL != tc.eol || f.Binary != tc.binary || f.Encoding != tc.encoding || f.Size != int64(len(tc.data)) {
				t.Fatal(f, err)
			}
			r := Request{Query: Query{Path: tc.name}, ExpectedMtime: f.Mtime, Content: f.Content + "z"}
			saved, err := a.writeEditorFile(root, r)
			if tc.binary {
				if err == nil {
					t.Fatal("binary write accepted")
				}
				return
			}
			if err != nil || saved.Content != r.Content || saved.Encoding != f.Encoding || saved.EOL != f.EOL {
				t.Fatal(saved, err)
			}
			if _, err = a.writeEditorFile(root, r); err == nil {
				t.Fatal("stale write accepted")
			}
		})
	}
}
func TestEditorRecreatesDeletedFile(t *testing.T) {
	dir := t.TempDir()
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	a := &API{}
	r := Request{Query: Query{Path: "docs/ru/note.md"}, Encoding: "utf-16le", Content: "draft"}
	saved, err := a.recreateEditorFile(root, r)
	if err != nil || saved.Content != "draft" || saved.Encoding != "utf-16le" || saved.Mtime == "" {
		t.Fatal(saved, err)
	}
	if _, err = a.recreateEditorFile(root, r); err != errEditorConflict {
		t.Fatal(err)
	}
	r.Path = "../outside.md"
	if _, err = a.recreateEditorFile(root, r); err == nil {
		t.Fatal("wrote outside the workspace")
	}
	if _, err = readEditorFile(root, "missing.md"); errorCode(missingFileCode(err)) != "file_missing" {
		t.Fatal(err)
	}
}

func TestEditorDiffSections(t *testing.T) {
	r := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	req := Request{Query: Query{Path: r}}
	project, err := a.workspaceRoute("project/add", req)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := h.workspaceList(project.(model.Project).ID)
	if err != nil {
		t.Fatal(err)
	}
	write(t, r, "hello.go", "staged\n")
	run(t, r, "add", "hello.go")
	write(t, r, "hello.go", "working\n")
	for _, tc := range []struct{ entity, left, right string }{
		{"diff:staged", "package hello\n\nvar Value = 1\n", "staged\n"},
		{"diff:working", "package hello\n\nvar Value = 1\n", "working\n"},
		{"diff:unstaged", "staged\n", "working\n"},
		{"diff:commit:HEAD", "", "package hello\n\nvar Value = 1\n"},
		{"diff:range:HEAD..HEAD", "package hello\n\nvar Value = 1\n", "package hello\n\nvar Value = 1\n"},
	} {
		t.Run(tc.entity, func(t *testing.T) {
			result, err := a.editorDiff(context.Background(), ws[0], "diff/section", Request{EntityID: tc.entity, Query: Query{Path: "hello.go"}})
			if err != nil {
				t.Fatal(err)
			}
			section := result.(map[string]editorFile)
			if section["original"].Content != tc.left || section["modified"].Content != tc.right {
				t.Fatal(section)
			}
		})
	}
}

func TestEditorFileMediaAndRawServe(t *testing.T) {
	r := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	project, err := a.workspaceRoute("project/add", Request{Query: Query{Path: r}})
	if err != nil {
		t.Fatal(err)
	}
	ws, err := h.workspaceList(project.(model.Project).ID)
	if err != nil {
		t.Fatal(err)
	}
	payload := []byte("0123456789abcdef")
	write(t, r, "clip.mp4", string(payload))
	write(t, r, "doc.pdf", "%PDF-1.4\n\x00binary")

	root, err := os.OpenRoot(ws[0].Path)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()

	media, err := readEditorFile(root, "clip.mp4")
	if err != nil || !media.Binary || media.Encoding != "raw" || media.Content != "" || media.MimeType != "video/mp4" || media.Size != int64(len(payload)) {
		t.Fatalf("unexpected media metadata: %+v err=%v", media, err)
	}
	pdf, err := readEditorFile(root, "doc.pdf")
	if err != nil || !pdf.Binary || pdf.MimeType != "application/pdf" {
		t.Fatalf("unexpected pdf metadata: %+v err=%v", pdf, err)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/fs/raw?workspaceId="+url.QueryEscape(ws[0].ID)+"&path=clip.mp4", nil)
	req.Header.Set("Range", "bytes=2-5")
	rec := httptest.NewRecorder()
	a.ServeHTTP(rec, req)
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("expected 206, got %d: %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Content-Type") != "video/mp4" || rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("unexpected headers: %+v", rec.Header())
	}
	if rec.Body.String() != "2345" {
		t.Fatalf("expected range body 2345, got %q", rec.Body.String())
	}
}

func TestEditorConflictSections(t *testing.T) {
	r := repo(t)
	run(t, r, "switch", "-c", "incoming")
	write(t, r, "grooming.md", "incoming\n")
	write(t, r, "hello.go", "incoming modification\n")
	run(t, r, "add", "-A")
	run(t, r, "commit", "-m", "Incoming")
	run(t, r, "switch", "main")
	run(t, r, "rm", "hello.go")
	write(t, r, "grooming.md", "current\n")
	run(t, r, "add", "-A")
	run(t, r, "commit", "-m", "Current")
	if _, err := git(r, "merge", "incoming"); err == nil {
		t.Fatal("expected conflicts")
	}

	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	project, err := a.workspaceRoute("project/add", Request{Query: Query{Path: r}})
	if err != nil {
		t.Fatal(err)
	}
	ws, err := h.workspaceList(project.(model.Project).ID)
	if err != nil {
		t.Fatal(err)
	}
	marked := readText(t, r, "grooming.md")
	for _, tc := range []struct{ entity, path, left, right string }{
		{"diff:unstaged", "grooming.md", "current\n", marked},
		{"diff:staged", "grooming.md", "current\n", "current\n"},
		{"diff:unstaged", "hello.go", "incoming modification\n", "incoming modification\n"},
	} {
		result, err := a.editorDiff(t.Context(), ws[0], "diff/section", Request{EntityID: tc.entity, Query: Query{Path: tc.path}})
		if err != nil {
			t.Fatal(err)
		}
		section := result.(map[string]editorFile)
		if section["original"].Content != tc.left || section["modified"].Content != tc.right {
			t.Fatalf("%s %s: %+v", tc.entity, tc.path, section)
		}
	}
	q := Query{Repo: r, Mode: "unstaged", Path: "grooming.md"}
	preview, err := IndexPreview(q)
	if err != nil {
		t.Fatal(err)
	}
	if err := ChangeIndex(q, preview.Hash, nil); err == nil || err.Error() != "Remove the remaining conflict markers before marking this file as resolved" {
		t.Fatalf("expected markers to block staging, got %v", err)
	}
	write(t, r, q.Path, "combined\n")
	preview, err = IndexPreview(q)
	if err != nil {
		t.Fatal(err)
	}
	req := Request{Query: q, ExpectedMtime: "stale"}
	req.Hash = preview.Hash
	if _, err = a.updateIndexWithUndo(req, checkoutVersion{}); err != errEditorConflict {
		t.Fatalf("expected a stale resolution to fail, got %v", err)
	}
	if err := ChangeIndex(q, preview.Hash, nil); err != nil {
		t.Fatal(err)
	}
	if run(t, r, "show", ":grooming.md") != "combined" || run(t, r, "ls-files", "-u", "--", q.Path) != "" ||
		run(t, r, "ls-files", "-u", "--", "hello.go") == "" {
		t.Fatal("expected only the reviewed file to be resolved")
	}
}

func TestEditorDetectsReplacementWithSameTime(t *testing.T) {
	root := t.TempDir()
	write(t, root, "note.txt", "original\n")
	path := filepath.Join(root, "note.txt")
	stamp := time.Date(2026, 10, 10, 12, 0, 0, 0, time.UTC)
	if err := os.Chtimes(path, stamp, stamp); err != nil {
		t.Fatal(err)
	}
	opened, err := readEditorFilePath(path)
	if err != nil || opened.Hash == "" {
		t.Fatal(opened, err)
	}
	write(t, root, "note.txt", "external\n")
	if err = os.Chtimes(path, stamp, stamp); err != nil {
		t.Fatal(err)
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	a := &API{}
	r := Request{Query: Query{Path: "note.txt"}, ExpectedMtime: opened.Mtime, ExpectedHash: opened.Hash, Content: "original LOCAL\n"}
	if _, err = a.writeEditorFilePath(path, r); err != errEditorConflict {
		t.Fatal(err)
	}
	if _, err = a.writeEditorFile(dir, r); err != errEditorConflict {
		t.Fatal(err)
	}
	if got := readText(t, root, "note.txt"); got != "external\n" {
		t.Fatal(got)
	}
}
