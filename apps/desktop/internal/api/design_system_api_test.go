package api

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func initDSRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if _, err := git(dir, "init"); err != nil {
		t.Fatal(err)
	}
	if _, err := git(dir, "config", "user.name", "Soviff"); err != nil {
		t.Fatal(err)
	}
	if _, err := git(dir, "config", "user.email", "releases@soviff.dev"); err != nil {
		t.Fatal(err)
	}
	root, err := Root(dir)
	if err != nil {
		t.Fatal(err)
	}
	return root
}

func TestHarnessRenameAndArchiveSession(t *testing.T) {
	repo := initDSRepo(t)
	store := &Store{Dir: t.TempDir()}
	h := NewHarness(store)
	defer h.Close()

	th, err := h.createLegacyTestThread(legacyThreadFixture{
		Repo:     repo,
		Provider: "codex",
		Model:    "gpt-5",
		Title:    "Initial title",
	})
	if err != nil {
		t.Fatal(err)
	}

	renamed, err := h.RenameThread(th.ID, "Updated title")
	if err != nil {
		t.Fatal(err)
	}
	if renamed.Title != "Updated title" {
		t.Fatalf("expected Updated title, got %q", renamed.Title)
	}

	list, err := h.ListThreads(ThreadsListRequest{Repo: repo})
	if err != nil || len(list.Threads) != 1 || list.Threads[0].Title != "Updated title" {
		t.Fatalf("unexpected threads after rename: %+v, err=%v", list, err)
	}

	if _, err := h.ArchiveThread(th.ID); err != nil {
		t.Fatal(err)
	}
	list, err = h.ListThreads(ThreadsListRequest{Repo: repo})
	if err != nil || len(list.Threads) != 0 {
		t.Fatalf("expected archived thread to be filtered out, got %+v, err=%v", list, err)
	}

	if err := h.DeleteThread(th.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := h.GetThread(th.ID); err == nil {
		t.Fatal("expected deleted thread to return error")
	}
}

func TestRenameThreadCountsUnicodeCharacters(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	th, err := h.createLegacyTestThread(legacyThreadFixture{Repo: initDSRepo(t), Provider: "codex", Model: "gpt-5", Title: "Initial"})
	if err != nil {
		t.Fatal(err)
	}
	for _, char := range []string{"a", "я", "🚀"} {
		title := strings.Repeat(char, 200)
		updated, err := h.RenameThread(th.ID, " "+title+" ")
		if err != nil || updated.Title != title {
			t.Fatalf("200 %s characters: %v", char, err)
		}
		if _, err := h.RenameThread(th.ID, title+char); err == nil {
			t.Fatalf("accepted 201 %s characters", char)
		}
	}
}

func TestCommitStagedAmend(t *testing.T) {
	repo := initDSRepo(t)
	file := filepath.Join(repo, "note.txt")
	if err := os.WriteFile(file, []byte("v1\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := git(repo, "add", "note.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := git(repo, "commit", "-m", "initial"); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(file, []byte("v2\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := git(repo, "add", "note.txt"); err != nil {
		t.Fatal(err)
	}
	v, err := readCheckout(repo, true)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := commitStaged(context.Background(), repo, v, GitAction{
		Message: "amended commit",
		Amend:   true,
	}); err != nil {
		t.Fatal(err)
	}

	subject, err := git(repo, "log", "-1", "--format=%s")
	if err != nil {
		t.Fatal(err)
	}
	if subject != "amended commit\n" {
		t.Fatalf("expected amended commit subject, got %q", subject)
	}
}

func TestOpenInTargetValidation(t *testing.T) {
	repo := initDSRepo(t)
	if err := openInTarget(repo, "unknown-app"); err == nil {
		t.Fatal("expected error for unsupported open target")
	}
	if err := openInTarget(t.TempDir(), "finder"); err == nil {
		t.Fatal("expected error for non-git directory")
	}
}
