package api

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func finishTestThread(t *testing.T, title string) (*Harness, Thread) {
	t.Helper()
	h := NewHarness(&Store{Dir: t.TempDir()})
	t.Cleanup(h.Close)
	thread, err := h.createLegacyTestThread(legacyThreadFixture{Repo: repo(t), Title: title, Isolated: true})
	if err != nil {
		t.Fatal(err)
	}
	return h, thread
}

func finishCommitFile(t *testing.T, repo, path, body, message string) {
	t.Helper()
	fullPath := filepath.Join(repo, path)
	if err := os.MkdirAll(filepath.Dir(fullPath), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fullPath, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	run(t, repo, "add", "--", path)
	run(t, repo, "commit", "-m", message)
}

func finishThread(t *testing.T, h *Harness, thread Thread, action string, preview ThreadFinishPreview) (Thread, error) {
	t.Helper()
	return h.FinishThread(ThreadFinishRequest{
		ID:           thread.ID,
		Action:       action,
		TargetBranch: preview.TargetBranch,
		ExpectedHead: preview.ExpectedHead,
		LossToken:    preview.LossToken,
	})
}

func TestFinishMergeFastForwardAndDiverged(t *testing.T) {
	for _, test := range []struct {
		name       string
		diverge    bool
		wantParent int
	}{
		{name: "fast forward", wantParent: 1},
		{name: "diverged merge commit", diverge: true, wantParent: 2},
	} {
		t.Run(test.name, func(t *testing.T) {
			h, thread := finishTestThread(t, "Finish merge")
			finishCommitFile(t, thread.Worktree, "task.txt", "task change\n", "Task change")
			if test.diverge {
				finishCommitFile(t, thread.Repo, "main.txt", "main change\n", "Main change")
			}
			preview, err := h.PreviewThreadFinish(thread.ID, "")
			if err != nil {
				t.Fatal(err)
			}
			if preview.MergeBlockedReason != "" {
				t.Fatalf("merge blocked: %s", preview.MergeBlockedReason)
			}
			if _, err := finishThread(t, h, thread, "merge", preview); err != nil {
				t.Fatal(err)
			}
			parents := strings.Fields(run(t, thread.Repo, "rev-list", "--parents", "-n", "1", "HEAD"))
			if got := len(parents) - 1; got != test.wantParent {
				t.Fatalf("merge parent count = %d, want %d", got, test.wantParent)
			}
			if run(t, thread.Repo, "show", "HEAD:task.txt") != "task change" {
				t.Fatal("task commit was not merged")
			}
			if _, err := os.Stat(thread.Worktree); !os.IsNotExist(err) {
				t.Fatalf("worktree remains after finish: %v", err)
			}
			if _, err := git(thread.Repo, "show-ref", "--verify", "refs/heads/"+thread.Branch); err == nil {
				t.Fatal("merged task branch remains")
			}
			finished, err := h.GetThread(thread.ID)
			if err != nil || finished.Thread.Outcome != "merged" || !finished.Thread.Archived {
				t.Fatalf("thread not marked merged: %+v, %v", finished.Thread, err)
			}
		})
	}
}

func TestFinishMergeConflictAbortsSourceCheckout(t *testing.T) {
	h, thread := finishTestThread(t, "Conflict task")
	finishCommitFile(t, thread.Worktree, "hello.go", "package hello\n\nvar Value = 2\n", "Task edit")
	finishCommitFile(t, thread.Repo, "hello.go", "package hello\n\nvar Value = 3\n", "Main edit")
	targetHead := run(t, thread.Repo, "rev-parse", "HEAD")
	preview, err := h.PreviewThreadFinish(thread.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	_, err = finishThread(t, h, thread, "merge", preview)
	if err == nil || !strings.Contains(err.Error(), "hello.go") {
		t.Fatalf("expected conflict path in error, got %v", err)
	}
	if got := run(t, thread.Repo, "rev-parse", "HEAD"); got != targetHead {
		t.Fatalf("source HEAD changed after conflict: %s", got)
	}
	if got := run(t, thread.Repo, "status", "--porcelain"); got != "" {
		t.Fatalf("source checkout is dirty after conflict: %s", got)
	}
	if _, err := os.Stat(thread.Worktree); err != nil {
		t.Fatalf("task worktree was removed after conflict: %v", err)
	}
	if run(t, thread.Repo, "rev-parse", "refs/heads/"+thread.Branch) != preview.ExpectedHead {
		t.Fatal("task branch moved after conflict")
	}
}

func TestFinishBlocksDirtyWorktreesAndCheckouts(t *testing.T) {
	t.Run("dirty task", func(t *testing.T) {
		h, thread := finishTestThread(t, "Dirty task")
		if err := os.WriteFile(filepath.Join(thread.Worktree, "local.txt"), []byte("local edit"), 0600); err != nil {
			t.Fatal(err)
		}
		preview, err := h.PreviewThreadFinish(thread.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		for _, action := range []string{"merge", "keep"} {
			if _, err := finishThread(t, h, thread, action, preview); err == nil || !strings.Contains(err.Error(), "Review") {
				t.Fatalf("%s accepted a dirty task worktree: %v", action, err)
			}
		}
		if _, err := finishThread(t, h, thread, "discard", preview); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(thread.Worktree); !os.IsNotExist(err) {
			t.Fatalf("discard left worktree: %v", err)
		}
	})

	t.Run("dirty source checkout", func(t *testing.T) {
		h, thread := finishTestThread(t, "Dirty checkout")
		finishCommitFile(t, thread.Worktree, "task.txt", "task change\n", "Task change")
		if err := os.WriteFile(filepath.Join(thread.Repo, "local.txt"), []byte("local edit"), 0600); err != nil {
			t.Fatal(err)
		}
		preview, err := h.PreviewThreadFinish(thread.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		if preview.MergeBlockedReason == "" {
			t.Fatal("merge preview did not block a dirty checkout")
		}
		if _, err := finishThread(t, h, thread, "merge", preview); err == nil || !strings.Contains(err.Error(), "checkout") {
			t.Fatalf("merge accepted a dirty source checkout: %v", err)
		}
		if _, err := os.Stat(thread.Worktree); err != nil {
			t.Fatalf("merge removed task worktree: %v", err)
		}
	})
}

func TestFinishRejectsStaleHeadAndLossList(t *testing.T) {
	t.Run("moved task head", func(t *testing.T) {
		h, thread := finishTestThread(t, "Moved head")
		preview, err := h.PreviewThreadFinish(thread.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		finishCommitFile(t, thread.Worktree, "task.txt", "task change\n", "Task change")
		if _, err := finishThread(t, h, thread, "keep", preview); err == nil || !strings.Contains(err.Error(), "HEAD changed") {
			t.Fatalf("finish accepted a moved task HEAD: %v", err)
		}
	})

	t.Run("new untracked file", func(t *testing.T) {
		h, thread := finishTestThread(t, "Loss list")
		if err := os.WriteFile(filepath.Join(thread.Worktree, "first.txt"), []byte("first"), 0600); err != nil {
			t.Fatal(err)
		}
		preview, err := h.PreviewThreadFinish(thread.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(thread.Worktree, "second.txt"), []byte("second"), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := finishThread(t, h, thread, "discard", preview); err == nil || !strings.Contains(err.Error(), "loss list changed") {
			t.Fatalf("discard accepted a stale loss list: %v", err)
		}
		if _, err := os.Stat(thread.Worktree); err != nil {
			t.Fatalf("stale discard removed worktree: %v", err)
		}
	})
}

func TestFinishCleanupRetriesBranchDelete(t *testing.T) {
	h, thread := finishTestThread(t, "Retry cleanup")
	finishCommitFile(t, thread.Worktree, "task.txt", "task change\n", "Task change")
	preview, err := h.PreviewThreadFinish(thread.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	refLock := filepath.Join(thread.Repo, ".git", filepath.FromSlash("refs/heads/"+thread.Branch)+".lock")
	if err := os.MkdirAll(filepath.Dir(refLock), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(refLock, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := finishThread(t, h, thread, "merge", preview); err == nil {
		t.Fatal("expected branch deletion failure")
	}
	if _, err := os.Stat(thread.Worktree); !os.IsNotExist(err) {
		t.Fatalf("expected removed worktree after failed branch cleanup: %v", err)
	}
	if err := os.Remove(refLock); err != nil {
		t.Fatal(err)
	}
	pending, err := h.PreviewThreadFinish(thread.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if pending.PendingAction != "merge" {
		t.Fatalf("pending action = %q, want merge", pending.PendingAction)
	}
	if _, err := finishThread(t, h, thread, "merge", pending); err != nil {
		t.Fatal(err)
	}
	if _, err := git(thread.Repo, "show-ref", "--verify", "refs/heads/"+thread.Branch); err == nil {
		t.Fatal("task branch remains after retry")
	}
}
