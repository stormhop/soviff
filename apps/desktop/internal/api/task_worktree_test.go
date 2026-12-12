package api

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
)

func TestTaskWorktreeBranchNames(t *testing.T) {
	const id = "e388087c6746013364087c9897e5a1c7"
	tests := []struct {
		name     string
		title    string
		want     string
		occupied []string
	}{
		{name: "latin", title: " Limit FAILED top-ups! ", want: "soviff/limit-failed-top-ups-e388"},
		{name: "cyrillic", title: "Лимит неудачных пополнений", want: "soviff/limit-neudachnykh-popolneniy-e388"},
		{name: "mixed", title: "Їжак 🚀 ў API 2.0", want: "soviff/yizhak-u-api-2-0-e388"},
		{name: "emoji only", title: "🚀✨", want: "soviff/task-e388087c6746"},
		{name: "empty", want: "soviff/task-e388087c6746"},
		{name: "long", title: strings.Repeat("Ш", 90), want: "soviff/" + strings.Repeat("sh", 20) + "-e388"},
		{name: "separator at limit", title: strings.Repeat("A", 39) + " b", want: "soviff/" + strings.Repeat("a", 39) + "-e388"},
		{
			name: "occupied", title: "Fix login", want: "soviff/fix-login-e38808",
			occupied: []string{"soviff/fix-login-e388", "soviff/fix-login-e3880"},
		},
		{
			name: "occupied fallback", title: "✨", want: "soviff/task-e388087c67460",
			occupied: []string{"soviff/task-e388087c6746"},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			source := run(t, repo(t), "rev-parse", "--show-toplevel")
			original := run(t, source, "rev-parse", "HEAD")
			for _, name := range test.occupied {
				run(t, source, "branch", name, original)
			}
			if len(test.occupied) > 0 {
				run(t, source, "commit", "--allow-empty", "-m", "Advance source branch")
			}
			h := NewHarness(&Store{Dir: t.TempDir()})
			defer h.Close()
			tree, err := h.createSessionWorktree(context.Background(), source, id, test.title)
			if err != nil {
				t.Fatal(err)
			}
			path, branch, base := tree.path, tree.branch, tree.base
			if branch != test.want {
				t.Fatalf("branch = %q, want %q", branch, test.want)
			}
			if current := run(t, path, "branch", "--show-current"); current != branch {
				t.Fatalf("worktree on %q, want %q", current, branch)
			}
			if run(t, path, "rev-parse", "HEAD") != base || base != run(t, source, "rev-parse", "HEAD") {
				t.Fatal("worktree does not start at the source commit")
			}
			for _, name := range test.occupied {
				if run(t, source, "rev-parse", "refs/heads/"+name) != original {
					t.Fatalf("existing branch %q moved", name)
				}
			}
		})
	}
}

func TestTaskBranchSkipsUnbornRefs(t *testing.T) {
	source := repo(t)
	base := run(t, source, "rev-parse", "HEAD")
	worktree := filepath.Join(t.TempDir(), "other")
	run(t, source, "worktree", "add", "--detach", worktree, base)
	run(t, worktree, "checkout", "--orphan", "soviff/fix-e388")
	const alias = "refs/heads/soviff/fix-e3880"
	const target = "refs/heads/unborn"
	run(t, source, "symbolic-ref", alias, target)

	branch, err := createTaskBranch(context.Background(), source, "Fix", "e388087c6746013364087c9897e5a1c7", base)
	if err != nil || branch != "soviff/fix-e38808" {
		t.Fatalf("branch = %q, err = %v", branch, err)
	}
	if run(t, source, "symbolic-ref", alias) != target {
		t.Fatal("foreign symbolic ref was replaced")
	}
	for _, ref := range []string{"refs/heads/soviff/fix-e388", target} {
		if _, err := git(source, "rev-parse", "--verify", ref); err == nil {
			t.Fatalf("unborn ref %q was populated", ref)
		}
	}
}
