package api

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDiscardUndoKeepsNewIgnoredFile(t *testing.T) {
	root := safetyRepo(t)
	write(t, root, ".gitignore", "build.local\n")
	run(t, root, "add", ".gitignore")
	run(t, root, "commit", "-m", "Ignore local output")
	write(t, root, ".gitignore", "")
	write(t, root, "build.local", "old\n")
	token, err := discardSelected(t, root, "build.local", ".gitignore")
	if err != nil {
		t.Fatal(err)
	}
	write(t, root, "build.local", "new\n")
	undo := func() error {
		_, err := (&API{}).runGitOperation(t.Context(), "discard/undo", Request{Query: Query{Repo: root}, UndoToken: token})
		return err
	}
	if err = undo(); err == nil || readText(t, root, "build.local") != "new\n" {
		t.Fatal("undo replaced a newer file", err)
	}
	if err = os.Remove(filepath.Join(root, "build.local")); err != nil {
		t.Fatal(err)
	}
	if err = undo(); err != nil {
		t.Fatal(err)
	}
	if readText(t, root, "build.local") != "old\n" || readText(t, root, ".gitignore") != "" {
		t.Fatal("undo did not restore the files")
	}
}

func TestUndoKeepsIntentToAdd(t *testing.T) {
	for _, action := range []string{"stage", "discard", "selection"} {
		t.Run(action, func(t *testing.T) {
			a := &API{}
			root := safetyRepo(t)
			write(t, root, "new.txt", "original text\n")
			run(t, root, "add", "-N", "new.txt")
			before := run(t, root, "status", "--porcelain=v1")
			switch action {
			case "stage":
				q := Query{Repo: root, Mode: "unstaged", Path: "new.txt"}
				preview, err := IndexPreview(q)
				if err != nil {
					t.Fatal(err)
				}
				req := safetyRequest(t, root, Request{Query: q, Undoable: true})
				req.GitAction.Hash = preview.Hash
				result, err := a.runGitOperation(t.Context(), "index", req)
				if err != nil {
					t.Fatal(err)
				}
				token := result.(map[string]string)["undoToken"]
				if _, err = a.runGitOperation(t.Context(), "index/undo", Request{Query: q, UndoToken: token}); err != nil {
					t.Fatal(err)
				}
			default:
				discard := discardFile
				if action == "selection" {
					discard = func(t *testing.T, root, path string) (string, error) { return discardSelected(t, root, path) }
				}
				token, err := discard(t, root, "new.txt")
				if err != nil {
					t.Fatal(err)
				}
				if err = UndoDiscard(root, token); err != nil {
					t.Fatal(err)
				}
			}
			if after := run(t, root, "status", "--porcelain=v1"); after != before {
				t.Fatalf("%q became %q", before, after)
			}
			if staged := run(t, root, "diff", "--cached", "--name-status"); staged != "" {
				t.Fatal(staged)
			}
			if got := readText(t, root, "new.txt"); got != "original text\n" {
				t.Fatal(got)
			}
		})
	}
}
