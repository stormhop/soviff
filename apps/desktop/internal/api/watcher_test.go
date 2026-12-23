package api

import (
	"context"
	"os"
	"path/filepath"
	"slices"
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
	runGit("config", "user.name", "Soviff")
	runGit("config", "user.email", "releases@soviff.dev")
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

type silentPlatformWatch struct{}

func (silentPlatformWatch) Close() {}

func newWatchTestRepo(t *testing.T, dir string) func(string, ...string) {
	t.Helper()
	runGit := func(repo string, args ...string) {
		t.Helper()
		if _, err := git(repo, args...); err != nil {
			t.Fatalf("git %v failed: %v", args, err)
		}
	}
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	runGit(dir, "init", "-b", "main")
	runGit(dir, "config", "user.name", "Soviff")
	runGit(dir, "config", "user.email", "releases@soviff.dev")
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("1\n"), 0644); err != nil {
		t.Fatal(err)
	}
	runGit(dir, "add", ".")
	runGit(dir, "commit", "-m", "initial")
	return runGit
}

func watchChange(t *testing.T, hub *RepoWatchHub, repo string, since uint64, timeout time.Duration, action func()) WatchResult {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	ch := make(chan WatchResult, 1)
	go func() {
		res, _ := hub.Watch(ctx, repo, since)
		ch <- res
	}()
	time.Sleep(150 * time.Millisecond)
	action()
	return <-ch
}

func TestRepoWatchSeesCommonGitDirOfLinkedWorktree(t *testing.T) {
	base := t.TempDir()
	main := filepath.Join(base, "main")
	wt := filepath.Join(base, "wt")
	runGit := newWatchTestRepo(t, main)
	runGit(main, "worktree", "add", "-b", "feat", wt)
	runGit(wt, "config", "branch.feat.remote", ".")
	runGit(wt, "config", "branch.feat.merge", "refs/heads/main")

	hub := NewRepoWatchHub()
	defer hub.Close()
	initial, err := hub.Watch(context.Background(), wt, 0)
	if err != nil {
		t.Fatal(err)
	}

	behind := watchChange(t, hub, wt, initial.Version, 5*time.Second, func() {
		if err := os.WriteFile(filepath.Join(main, "b.txt"), []byte("1\n"), 0644); err != nil {
			t.Fatal(err)
		}
		runGit(main, "add", ".")
		runGit(main, "commit", "-m", "upstream moved")
	})
	if !behind.Changed {
		t.Fatalf("commit on upstream branch in the main checkout was not noticed: %+v", behind)
	}

	moved := watchChange(t, hub, wt, behind.Version, 5*time.Second, func() {
		runGit(main, "update-ref", "refs/heads/feat", "main")
	})
	if !moved.Changed {
		t.Fatalf("worktree branch moved from another checkout was not noticed: %+v", moved)
	}
}

func TestRepoWatchSafetyRecheckCatchesMissedEvents(t *testing.T) {
	previousWatch, previousSafety := startRepoPlatformWatch, watchSafetyInterval
	startRepoPlatformWatch = func([]string, func([]string)) (platformWatch, error) { return silentPlatformWatch{}, nil }
	watchSafetyInterval = 400 * time.Millisecond
	defer func() { startRepoPlatformWatch, watchSafetyInterval = previousWatch, previousSafety }()

	repo := filepath.Join(t.TempDir(), "repo")
	newWatchTestRepo(t, repo)
	hub := NewRepoWatchHub()
	defer hub.Close()
	initial, err := hub.Watch(context.Background(), repo, 0)
	if err != nil {
		t.Fatal(err)
	}
	res := watchChange(t, hub, repo, initial.Version, 5*time.Second, func() {
		if err := os.WriteFile(filepath.Join(repo, "a.txt"), []byte("2\n"), 0644); err != nil {
			t.Fatal(err)
		}
	})
	if !res.Changed {
		t.Fatalf("safety recheck did not notice a change without file events: %+v", res)
	}
}

func TestRepoWatchRecheckOnDemand(t *testing.T) {
	previousWatch := startRepoPlatformWatch
	startRepoPlatformWatch = func([]string, func([]string)) (platformWatch, error) { return silentPlatformWatch{}, nil }
	defer func() { startRepoPlatformWatch = previousWatch }()

	repo := filepath.Join(t.TempDir(), "repo")
	newWatchTestRepo(t, repo)
	hub := NewRepoWatchHub()
	defer hub.Close()
	initial, err := hub.Watch(context.Background(), repo, 0)
	if err != nil {
		t.Fatal(err)
	}
	started := time.Now()
	res := watchChange(t, hub, repo, initial.Version, 5*time.Second, func() {
		if err := os.WriteFile(filepath.Join(repo, "a.txt"), []byte("2\n"), 0644); err != nil {
			t.Fatal(err)
		}
		hub.Recheck(repo)
	})
	if !res.Changed || time.Since(started) > 3*time.Second {
		t.Fatalf("on-demand recheck did not report the change promptly: %+v after %s", res, time.Since(started))
	}
}

func TestWatchPacingBacksOffForSlowRepositories(t *testing.T) {
	cases := []struct {
		check, gap, safety time.Duration
	}{
		{0, 0, 60 * time.Second},
		{30 * time.Millisecond, 90 * time.Millisecond, 60 * time.Second},
		{time.Second, 3 * time.Second, 60 * time.Second},
		{5 * time.Second, 15 * time.Second, 100 * time.Second},
		{time.Minute, 60 * time.Second, 5 * time.Minute},
	}
	for _, c := range cases {
		if got := watchCheckGap(c.check); got != c.gap {
			t.Errorf("gap after %s check = %s, want %s", c.check, got, c.gap)
		}
		if got := watchSafetyDelay(c.check); got != c.safety {
			t.Errorf("safety delay after %s check = %s, want %s", c.check, got, c.safety)
		}
	}
}

func TestRepoWatchFetchWithoutUpstream(t *testing.T) {
	local, source, _ := trackingFixture(t)
	run(t, local, "switch", "-c", "topic")
	run(t, source, "branch", "topic")
	hub := NewRepoWatchHub()
	defer hub.Close()
	initial, err := hub.Watch(t.Context(), local, 0)
	if err != nil {
		t.Fatal(err)
	}
	res := watchChange(t, hub, local, initial.Version, 5*time.Second, func() {
		run(t, local, "fetch", "origin")
		hub.Recheck(local)
	})
	if !res.Changed {
		t.Fatal("did not notice the new remote branch for a local branch without upstream")
	}
}

func TestRepoWatchReportsPathsWithoutFileEvents(t *testing.T) {
	previousWatch := startRepoPlatformWatch
	var emit func([]string)
	startRepoPlatformWatch = func(_ []string, notify func([]string)) (platformWatch, error) {
		emit = notify
		return silentPlatformWatch{}, nil
	}
	defer func() { startRepoPlatformWatch = previousWatch }()

	repo := filepath.Join(t.TempDir(), "repo")
	runGit := newWatchTestRepo(t, repo)
	hub := NewRepoWatchHub()
	defer hub.Close()
	initial, err := hub.Watch(t.Context(), repo, 0)
	if err != nil {
		t.Fatal(err)
	}
	version := initial.Version
	for _, action := range []func(){
		func() { write(t, repo, "a.txt", "changed\n") },
		func() { write(t, repo, "a.txt", "changed again\n") },
		func() { runGit(repo, "checkout", "--", "a.txt") },
	} {
		res := watchChange(t, hub, repo, version, 5*time.Second, func() {
			action()
			emit(nil)
		})
		if !res.Changed || !slices.Equal(res.Paths, []string{"a.txt"}) {
			t.Fatalf("changed paths = %+v", res)
		}
		version = res.Version
	}
}

func TestRepoWatchSkipsGitStatusForIgnoredFiles(t *testing.T) {
	previousWatch := startRepoPlatformWatch
	var emit func([]string)
	startRepoPlatformWatch = func(_ []string, notify func([]string)) (platformWatch, error) {
		emit = notify
		return silentPlatformWatch{}, nil
	}
	defer func() { startRepoPlatformWatch = previousWatch }()

	repo := filepath.Join(resolveRealPath(t.TempDir()), "repo")
	runGit := newWatchTestRepo(t, repo)
	if err := os.WriteFile(filepath.Join(repo, ".gitignore"), []byte("build/\n"), 0644); err != nil {
		t.Fatal(err)
	}
	runGit(repo, "add", ".")
	runGit(repo, "commit", "-m", "ignore build")
	if err := os.MkdirAll(filepath.Join(repo, "build"), 0755); err != nil {
		t.Fatal(err)
	}
	hub := NewRepoWatchHub()
	defer hub.Close()
	initial, err := hub.Watch(t.Context(), repo, 0)
	if err != nil {
		t.Fatal(err)
	}
	ignored := filepath.Join(repo, "build", "out.o")
	for path, content := range map[string]string{ignored: "x", filepath.Join(repo, "a.txt"): "2\n"} {
		if err := os.WriteFile(path, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	res := watchChange(t, hub, repo, initial.Version, 1200*time.Millisecond, func() { emit([]string{ignored}) })
	if res.Changed {
		t.Fatalf("an ignored file caused a full repository check: %+v", res)
	}
	res = watchChange(t, hub, repo, initial.Version, 5*time.Second, func() {
		emit([]string{ignored, filepath.Join(repo, "a.txt")})
	})
	if !res.Changed || len(res.Paths) != 1 || res.Paths[0] != "a.txt" {
		t.Fatalf("a tracked change next to an ignored one was lost: %+v", res)
	}
	runGit(repo, "add", "a.txt")
	staged := watchChange(t, hub, repo, res.Version, 5*time.Second, func() {
		emit([]string{ignored, filepath.Join(repo, ".git", "index")})
	})
	if !staged.Changed || staged.state.index == res.state.index || staged.state.status == res.state.status {
		t.Fatalf("staging next to an ignored change was lost: %+v", staged)
	}
}
