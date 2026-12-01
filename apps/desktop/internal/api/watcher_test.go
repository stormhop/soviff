package api

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRepoWatchDetectsWorktreeAndGitChanges(t *testing.T) {
	repo := t.TempDir()
	runGit := func(args ...string) {
		t.Helper()
		if _, err := git(repo, args...); err != nil {
			t.Fatalf("git %v failed: %v", args, err)
		}
	}
	runGit("init", "-b", "main")
	runGit("config", "user.name", "Hunklo")
	runGit("config", "user.email", "releases@hunklo.dev")
	file := filepath.Join(repo, "hello.txt")
	if err := os.WriteFile(file, []byte("one\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, ".gitignore"), []byte("ignored.log\n"), 0644); err != nil {
		t.Fatal(err)
	}
	runGit("add", ".")
	runGit("commit", "-m", "initial")

	hub := NewRepoWatchHub()
	defer hub.Close()

	initRes, err := hub.Watch(context.Background(), repo, 0)
	if err != nil {
		t.Fatalf("initial watch failed: %v", err)
	}
	if initRes.Version == 0 || initRes.Changed {
		t.Fatalf("unexpected initial watch result: %+v", initRes)
	}

	waitForChange := func(since uint64, action func()) uint64 {
		t.Helper()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		type out struct {
			res WatchResult
			err error
		}
		ch := make(chan out, 1)
		go func() {
			res, err := hub.Watch(ctx, repo, since)
			ch <- out{res, err}
		}()
		time.Sleep(100 * time.Millisecond)
		action()
		res := <-ch
		if res.err != nil {
			t.Fatalf("watch failed: %v", res.err)
		}
		if !res.res.Changed || res.res.Version <= since {
			t.Fatalf("expected version bump after disk change, got %+v (since=%d)", res.res, since)
		}
		return res.res.Version
	}

	v1 := waitForChange(initRes.Version, func() {
		if err := os.WriteFile(file, []byte("two\n"), 0644); err != nil {
			t.Fatal(err)
		}
	})

	v2 := waitForChange(v1, func() {
		if err := os.WriteFile(file, []byte("three\n"), 0644); err != nil {
			t.Fatal(err)
		}
	})

	v3 := waitForChange(v2, func() {
		if err := os.WriteFile(filepath.Join(repo, "brand-new.txt"), []byte("fresh\n"), 0644); err != nil {
			t.Fatal(err)
		}
	})

	v4 := waitForChange(v3, func() {
		runGit("add", "hello.txt")
	})

	ctxIgnored, cancelIgnored := context.WithTimeout(context.Background(), 450*time.Millisecond)
	defer cancelIgnored()
	if err := os.WriteFile(filepath.Join(repo, "ignored.log"), []byte("noise\n"), 0644); err != nil {
		t.Fatal(err)
	}
	resIgnored, errIgnored := hub.Watch(ctxIgnored, repo, v4)
	if errIgnored == nil && resIgnored.Changed {
		t.Fatalf("gitignored file should not trigger watch change, got %+v", resIgnored)
	}
}
