package api

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestLimitUntrackedKeepsSmallFolders(t *testing.T) {
	var paths []string
	for i := range 300 {
		paths = append(paths, fmt.Sprintf("apps/web/node_modules/p%03d/index.js", i))
	}
	paths = append(paths, "apps/web/src/new.ts", "readme.txt")
	shown, hidden := limitUntracked(paths, 20)
	if len(shown) != 20 || len(hidden) != len(paths)-20 {
		t.Fatal(len(shown), len(hidden))
	}
	if !slices.Contains(shown, "apps/web/src/new.ts") || !slices.Contains(shown, "readme.txt") || !slices.IsSorted(shown) {
		t.Fatal(shown)
	}
	if shown, hidden := limitUntracked(paths, len(paths)); len(shown) != len(paths) || hidden != nil {
		t.Fatal(len(shown), len(hidden))
	}
}

func TestGitListLimitDoesNotCoverPatches(t *testing.T) {
	for command, want := range map[string]bool{
		"--no-optional-locks status -z":           true,
		"-c a=b ls-files -z":                      true,
		"diff --raw --numstat -z --":              true,
		"diff --unified=5 --raw -z HEAD -- a":     false,
		"-c color.ui=false diff --unified=5 HEAD": false,
		"diff HEAD -- --name-only":                false,
		"show HEAD":                               false,
	} {
		if got := listsGitPaths(strings.Fields(command)); got != want {
			t.Fatal(command, got)
		}
	}
	root := safetyRepo(t)
	if _, err := gitCommandLimit(context.Background(), time.Minute, root, nil, nil, 1, "ls-files"); !errors.Is(err, errGitListTooLarge) {
		t.Fatal(err)
	}
}

func TestManyUntrackedFilesKeepGitUsable(t *testing.T) {
	root := safetyRepo(t)
	dir := filepath.Join(root, "node_modules", strings.Repeat("p", 200), strings.Repeat("q", 200))
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	const count = 11000
	for i := range count {
		if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("%06d.js", i)), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(t, root, "src/new.ts", "new\n")
	write(t, root, "hello.go", "changed\n")
	a := &API{}
	for _, action := range []string{"", "summary"} {
		value, err := a.handleGit(context.Background(), "state", Request{Query: Query{Repo: root}, Action: action})
		if err != nil {
			t.Fatal(err)
		}
		state := value.(publishState)
		if len(state.Unstaged) != untrackedListLimit+1 || state.HiddenFiles != count+1-untrackedListLimit {
			t.Fatal(len(state.Unstaged), state.HiddenFiles)
		}
		for _, path := range []string{"src/new.ts", "hello.go"} {
			if !slices.ContainsFunc(state.Unstaged, func(f File) bool { return f.Path == path }) {
				t.Fatal("Missing", path)
			}
		}
	}
	v, err := readReviewInputs(root, false)
	if err != nil || len(v.hidden) == 0 {
		t.Fatal(err)
	}
	if _, err := IndexPreview(Query{Repo: root, Mode: "unstaged", Path: v.hidden[0]}); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadDiff(Query{Repo: root, Mode: "unstaged", Path: v.hidden[0]}); err != nil {
		t.Fatal(err)
	}
	files, err := comparisonFiles(root, []string{"HEAD"}, "working")
	if err != nil || len(files) != count+2 {
		t.Fatal(len(files), err)
	}
	if readRepoState(root, filepath.Join(root, ".git"), filepath.Join(root, ".git")).head == "" {
		t.Fatal("The watcher could not read the repository")
	}
	if _, err := a.sidebarGit(context.Background(), root, "git/stage-all", safetyRequest(t, root, Request{})); err != nil {
		t.Fatal(err)
	}
	value, err := a.handleGit(context.Background(), "state", Request{Query: Query{Repo: root}})
	if err != nil {
		t.Fatal(err)
	}
	if state := value.(publishState); len(state.Staged) != count+2 || state.HiddenFiles != 0 {
		t.Fatal(len(state.Staged), state.HiddenFiles)
	}
}
