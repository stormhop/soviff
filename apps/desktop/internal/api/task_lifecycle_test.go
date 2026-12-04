package api

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDeleteWorktreeLifecycle(t *testing.T) {
	for _, test := range []struct {
		name     string
		commit   bool
		dirty    bool
		blockRef bool
	}{
		{name: "clean"},
		{name: "unmerged commit", commit: true},
		{name: "dirty worktree", dirty: true},
		{name: "retry after branch deletion failed", blockRef: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			source := repo(t)
			state := &Store{Dir: t.TempDir()}
			h := NewHarness(state)
			defer func() { h.Close() }()
			thread, err := h.createLegacyTestThread(legacyThreadFixture{Repo: source, Title: "Task", Isolated: true})
			if err != nil {
				t.Fatal(err)
			}
			if test.commit {
				run(t, thread.Worktree, "commit", "--allow-empty", "-m", "Unmerged change")
			}
			head := run(t, thread.Worktree, "rev-parse", "HEAD")
			if test.dirty {
				if err := os.WriteFile(filepath.Join(thread.Worktree, "important.txt"), []byte("save me"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			ref := "refs/heads/" + thread.Branch
			lock := filepath.Join(thread.Repo, ".git", filepath.FromSlash(ref)+".lock")
			if test.blockRef {
				if err := os.WriteFile(lock, nil, 0600); err != nil {
					t.Fatal(err)
				}
			}
			result, err := h.DeleteThreadConfirmed(thread.ID, true)
			if test.dirty {
				if err == nil || !strings.Contains(err.Error(), "Review") {
					t.Fatalf("unsafe delete: %v", err)
				}
				if _, err := os.Stat(filepath.Join(thread.Worktree, "important.txt")); err != nil {
					t.Fatal(err)
				}
				return
			}
			if test.blockRef {
				if err == nil {
					t.Fatal("expected ref deletion failure")
				}
				if _, err := os.Stat(thread.Worktree); !os.IsNotExist(err) {
					t.Fatalf("expected removed worktree: %v", err)
				}
				if got := run(t, source, "rev-parse", ref); got != head {
					t.Fatalf("branch moved to %s", got)
				}
				if err := os.Remove(lock); err != nil {
					t.Fatal(err)
				}
				other := filepath.Join(t.TempDir(), "other checkout")
				run(t, source, "worktree", "add", other, thread.Branch)
				if _, err := h.DeleteThreadConfirmed(thread.ID, true); err == nil {
					t.Fatal("deleted branch checked out in a different worktree")
				}
				if got := run(t, other, "rev-parse", "HEAD"); got != head {
					t.Fatalf("changed another worktree to %q", got)
				}
				run(t, source, "worktree", "remove", other)
				h.Close()
				h = NewHarness(state)
				result, err = h.DeleteThreadConfirmed(thread.ID, true)
			}
			if err != nil {
				t.Fatal(err)
			}
			if _, err := os.Stat(thread.Worktree); !os.IsNotExist(err) {
				t.Fatalf("expected removed worktree: %v", err)
			}
			if test.commit {
				if result.KeptBranch != thread.Branch || run(t, source, "rev-parse", ref) != head {
					t.Fatalf("unmerged branch was not retained: %+v", result)
				}
			} else if result.KeptBranch != "" {
				t.Fatalf("unexpected retained branch %q", result.KeptBranch)
			} else if _, err := git(source, "show-ref", "--verify", ref); err == nil {
				t.Fatal("empty task branch still exists")
			}
			if _, err := h.GetThread(thread.ID); err == nil {
				t.Fatal("deleted thread still exists")
			}
		})
	}
}

func TestFinishedThreadRejectsWrites(t *testing.T) {
	source := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread, err := h.createLegacyTestThread(legacyThreadFixture{Repo: source, Title: "Finish", Isolated: true})
	if err != nil {
		t.Fatal(err)
	}
	if thread.TargetBranch != run(t, source, "branch", "--show-current") {
		t.Fatalf("wrong target branch %q", thread.TargetBranch)
	}
	run(t, thread.Worktree, "commit", "--allow-empty", "-m", "Unmerged work to keep")
	p, err := h.PreviewThreadFinish(thread.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	finished, err := h.FinishThread(ThreadFinishRequest{ID: thread.ID, Action: "keep", ExpectedHead: p.ExpectedHead})
	if err != nil || finished.Outcome != "kept" || finished.Branch != thread.Branch || run(t, source, "rev-parse", "refs/heads/"+thread.Branch) != p.ExpectedHead {
		t.Fatalf("branch was not kept: %+v, %v", finished, err)
	}
	if _, err := os.Stat(thread.Worktree); !os.IsNotExist(err) {
		t.Fatalf("kept thread still has a worktree: %v", err)
	}
	for _, check := range []struct {
		name string
		run  func() error
	}{
		{"send", func() error {
			_, err := h.SendThread(ThreadSendRequest{ID: thread.ID, Repo: source, Prompt: "Do work"})
			return err
		}},
		{"continue", func() error { _, err := h.ContinueThread(thread.ID); return err }},
		{"undo", func() error { _, err := h.UndoTurn(thread.ID, "turn", "turn"); return err }},
		{"restore", func() error { _, err := h.RestoreThread(thread.ID); return err }},
		{"rename", func() error { _, err := h.RenameThread(thread.ID, "New name"); return err }},
	} {
		t.Run(check.name, func(t *testing.T) {
			if err := check.run(); err == nil || !strings.Contains(err.Error(), "read-only") {
				t.Fatalf("expected read-only error, got %v", err)
			}
		})
	}
	deleted, err := h.DeleteThreadConfirmed(thread.ID, false)
	if err != nil || deleted.KeptBranch != thread.Branch || run(t, source, "rev-parse", "refs/heads/"+thread.Branch) != p.ExpectedHead {
		t.Fatalf("delete lost a previously kept branch: %+v, %v", deleted, err)
	}
}

func TestFinishTargetFromDetachedCheckout(t *testing.T) {
	source := repo(t)
	run(t, source, "checkout", "--detach")
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread, err := h.createLegacyTestThread(legacyThreadFixture{Repo: source, Isolated: true, Title: "Independent task"})
	if err != nil {
		t.Fatal(err)
	}
	if thread.TargetBranch != "" {
		t.Fatalf("unexpected target %q", thread.TargetBranch)
	}
	run(t, thread.Worktree, "commit", "--allow-empty", "-m", "New commit")
	p, err := h.PreviewThreadFinish(thread.ID, "")
	if err != nil || p.TargetBranch != "" || p.MergeBlockedReason == "" || p.CommitsAhead != 1 {
		t.Fatalf("detached preview = %+v, error %v", p, err)
	}
	selected, err := h.PreviewThreadFinish(thread.ID, "main")
	if err != nil || selected.MergeBlockedReason == "" {
		t.Fatalf("merge with detached source: %+v, %v", selected, err)
	}
	run(t, source, "switch", "main")
	selected, err = h.PreviewThreadFinish(thread.ID, "main")
	if err != nil || selected.MergeBlockedReason != "" {
		t.Fatalf("selected target: %+v, %v", selected, err)
	}
	if _, err := h.FinishThread(ThreadFinishRequest{ID: thread.ID, Action: "merge", ExpectedHead: p.ExpectedHead}); err == nil {
		t.Fatal("merge without target succeeded")
	}
	finished, err := h.FinishThread(ThreadFinishRequest{ID: thread.ID, Action: "merge", TargetBranch: "main", ExpectedHead: selected.ExpectedHead})
	if err != nil || finished.Outcome != "merged" || finished.TargetBranch != "main" || run(t, source, "rev-parse", "HEAD") != selected.ExpectedHead {
		t.Fatalf("explicit merge: %+v, err %v", finished, err)
	}
}

func TestFinishRefusesActiveCheckouts(t *testing.T) {
	source := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread, err := h.createLegacyTestThread(legacyThreadFixture{Repo: source, Isolated: true, Title: "Task"})
	if err != nil {
		t.Fatal(err)
	}
	head := run(t, thread.Worktree, "rev-parse", "HEAD")
	for _, workspace := range []string{thread.Repo, thread.Worktree} {
		for _, active := range []bool{false, true} {
			if active {
				h.mu.Lock()
				h.activeWorkspaces["another"] = workspace
				h.mu.Unlock()
			} else {
				h.gitWrites.Store(workspace, true)
				api := API{Harness: h}
				if _, err := api.handleGit(context.Background(), "fetch", Request{Query: Query{Repo: workspace}}); err == nil {
					t.Fatal("fetch bypassed checkout lock")
				}
			}
			preview, err := h.PreviewThreadFinish(thread.ID, "")
			if err == nil && (preview.MergeBlockedReason == "" || preview.KeepBlockedReason == "" || preview.DiscardBlockedReason == "") {
				t.Fatalf("expected all three reasons for busy checkout: %+v", preview)
			}
			if _, err := h.FinishThread(ThreadFinishRequest{ID: thread.ID, Action: "keep", ExpectedHead: head}); err == nil {
				t.Fatalf("removed busy worktree %q, agent active = %v", workspace, active)
			}
			if active {
				h.mu.Lock()
				delete(h.activeWorkspaces, "another")
				h.mu.Unlock()
			} else {
				h.gitWrites.Delete(workspace)
			}
		}
	}
	run(t, source, "switch", "-c", "another")
	if _, err := h.FinishThread(ThreadFinishRequest{ID: thread.ID, Action: "merge", TargetBranch: "main", ExpectedHead: head}); err == nil {
		t.Fatal("merged with a different branch checked out")
	}
	if got := run(t, source, "branch", "--show-current"); got != "another" {
		t.Fatalf("switched source to %q", got)
	}
	if got := run(t, thread.Worktree, "rev-parse", "HEAD"); got != head {
		t.Fatalf("changed task HEAD: %q", got)
	}
}

func TestFinishPreservesIgnoredFileInTarget(t *testing.T) {
	source := repo(t)
	write(t, source, ".gitignore", "local.env\n")
	run(t, source, "add", ".gitignore")
	run(t, source, "commit", "-m", "Ignore local settings")
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread, err := h.createLegacyTestThread(legacyThreadFixture{Repo: source, Isolated: true, Title: "Settings"})
	if err != nil {
		t.Fatal(err)
	}
	write(t, thread.Worktree, "local.env", "tracked replacement\n")
	run(t, thread.Worktree, "add", "-f", "local.env")
	run(t, thread.Worktree, "commit", "-m", "Track settings")
	write(t, source, "local.env", "local settings\n")
	oldHead := run(t, source, "rev-parse", "HEAD")
	taskHead := run(t, thread.Worktree, "rev-parse", "HEAD")
	if _, err := h.FinishThread(ThreadFinishRequest{ID: thread.ID, Action: "merge", TargetBranch: "main", ExpectedHead: taskHead}); err == nil {
		t.Fatal("merge overwrote an ignored file in the source checkout")
	}
	data, err := os.ReadFile(filepath.Join(source, "local.env"))
	if err != nil || string(data) != "local settings\n" || run(t, source, "rev-parse", "HEAD") != oldHead || run(t, thread.Worktree, "rev-parse", "HEAD") != taskHead {
		t.Fatalf("checkout or task changed after refused merge, file %q, err %v", data, err)
	}
}

func TestFinishRechecksIgnoredFilesAfterMergeHook(t *testing.T) {
	source := repo(t)
	write(t, source, ".gitignore", "generated.env\n")
	run(t, source, "add", ".gitignore")
	run(t, source, "commit", "-m", "Ignore generated settings")
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread, err := h.createLegacyTestThread(legacyThreadFixture{Repo: source, Isolated: true, Title: "Merge with hook"})
	if err != nil {
		t.Fatal(err)
	}
	run(t, thread.Worktree, "commit", "--allow-empty", "-m", "Feature")
	run(t, source, "config", "test.taskPath", thread.Worktree)
	hook := filepath.Join(source, ".git", "hooks", "post-merge")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\ntask=$(git config test.taskPath) || exit 1\necho generated > \"$task/generated.env\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	p, err := h.PreviewThreadFinish(thread.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	req := ThreadFinishRequest{ID: thread.ID, Action: "merge", TargetBranch: "main", ExpectedHead: p.ExpectedHead, LossToken: p.LossToken}
	if _, err := h.FinishThread(req); err == nil {
		t.Fatal("removed an ignored file that appeared after confirmation")
	}
	if run(t, source, "rev-parse", "HEAD") != p.ExpectedHead {
		t.Fatal("expected a successful merge before cleanup")
	}
	if _, err := os.Stat(filepath.Join(thread.Worktree, "generated.env")); err != nil {
		t.Fatal(err)
	}
	run(t, source, "switch", "-c", "next-task")
	next, err := h.PreviewThreadFinish(thread.ID, "")
	if err != nil || len(next.IgnoredFiles) != 1 || next.IgnoredFiles[0] != "generated.env" || next.LossToken == p.LossToken || next.MergeBlockedReason != "" {
		t.Fatalf("cannot retry with updated losses: %+v, %v", next, err)
	}
	req.LossToken = next.LossToken
	if _, err := h.FinishThread(req); err != nil {
		t.Fatal(err)
	}
	if got := run(t, source, "branch", "--show-current"); got != "next-task" {
		t.Fatalf("unexpected checkout after retry: %s", got)
	}
}

func TestFinishDoesNotCountTaskBranchAsItsOwnMergeTarget(t *testing.T) {
	source := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread, err := h.createLegacyTestThread(legacyThreadFixture{Repo: source, Isolated: true, Title: "Separate task"})
	if err != nil {
		t.Fatal(err)
	}
	run(t, thread.Worktree, "commit", "--allow-empty", "-m", "Unmerged work")
	p, err := h.PreviewThreadFinish(thread.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, branch := range p.Targets {
		if branch == thread.Branch {
			t.Fatal("target selector offered the task branch itself")
		}
	}
	p, err = h.PreviewThreadFinish(thread.ID, thread.Branch)
	if err == nil && p.DiscardBlockedReason == "" && p.CommitsAhead == 0 {
		t.Fatal("discard preview hid an unmerged commit")
	}
	if _, err := h.FinishThread(ThreadFinishRequest{ID: thread.ID, Action: "discard", TargetBranch: thread.Branch, ExpectedHead: p.ExpectedHead, LossToken: p.LossToken}); err == nil {
		t.Fatal("discard accepted the task branch as its own target")
	}
}

func TestFinishRefusesGitOperationInEitherCheckout(t *testing.T) {
	h, thread := finishTestThread(t, "Active Git operation")
	p, err := h.PreviewThreadFinish(thread.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, checkout := range []string{thread.Repo, thread.Worktree} {
		dir := run(t, checkout, "rev-parse", "--absolute-git-dir")
		lock := filepath.Join(dir, "index.lock")
		if err := os.WriteFile(lock, nil, 0600); err != nil {
			t.Fatal(err)
		}
		for _, action := range []string{"merge", "keep", "discard"} {
			if _, err := finishThread(t, h, thread, action, p); err == nil || !strings.Contains(err.Error(), "Git operation") {
				t.Fatalf("%s while index locked in %s: %v", action, checkout, err)
			}
		}
		if err := os.Remove(lock); err != nil {
			t.Fatal(err)
		}
	}
	if got := run(t, thread.Worktree, "rev-parse", "HEAD"); got != p.ExpectedHead {
		t.Fatalf("changed task HEAD: %q", got)
	}
}
