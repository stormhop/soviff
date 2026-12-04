package api

import (
	"context"
	"os"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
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
