package api

import (
	"slices"
	"strings"
	"testing"
)

func turnFilePaths(files []File) []string {
	paths := []string{}
	for _, file := range files {
		paths = append(paths, file.Path)
	}
	slices.Sort(paths)
	return paths
}

func TestTurnChangesFollowTheBranchTheAgentSwitchedTo(t *testing.T) {
	for _, test := range []struct {
		name  string
		setup func(*testing.T, string)
		act   func(*testing.T, string)
		want  []string
	}{
		{name: "no edits", act: func(t *testing.T, dir string) {
			run(t, dir, "switch", "feature")
		}},
		{name: "uncommitted edits", want: []string{"feature.txt", "new.txt"}, act: func(t *testing.T, dir string) {
			run(t, dir, "switch", "feature")
			write(t, dir, "feature.txt", "feature\nagent\n")
			write(t, dir, "new.txt", "new\n")
		}},
		{name: "staged edit", want: []string{"feature.txt"}, act: func(t *testing.T, dir string) {
			run(t, dir, "switch", "feature")
			write(t, dir, "feature.txt", "feature\nagent\n")
			run(t, dir, "add", "feature.txt")
		}},
		{name: "commits and an uncommitted edit", want: []string{"feature.txt", "new.txt"}, act: func(t *testing.T, dir string) {
			run(t, dir, "switch", "feature")
			write(t, dir, "feature.txt", "feature\nagent\n")
			run(t, dir, "commit", "-am", "Agent")
			run(t, dir, "commit", "--amend", "-m", "Agent again")
			write(t, dir, "new.txt", "new\n")
		}},
		{name: "amended existing commit", want: []string{"feature.txt"}, act: func(t *testing.T, dir string) {
			run(t, dir, "switch", "feature")
			write(t, dir, "feature.txt", "feature\nagent\n")
			run(t, dir, "commit", "-a", "--amend", "-m", "Feature again")
		}},
		{name: "new branch after a commit", want: []string{"feature.txt", "new.txt"}, act: func(t *testing.T, dir string) {
			run(t, dir, "switch", "feature")
			write(t, dir, "feature.txt", "feature\nagent\n")
			run(t, dir, "commit", "-am", "Agent")
			run(t, dir, "switch", "-c", "follow-up")
			write(t, dir, "new.txt", "new\n")
		}},
		{name: "new branch from the current commit", want: []string{"main.txt"}, act: func(t *testing.T, dir string) {
			run(t, dir, "switch", "-c", "topic")
			write(t, dir, "main.txt", "main\nagent\n")
			run(t, dir, "commit", "-am", "Agent")
		}},
		{name: "detached commit", want: []string{"new.txt"}, act: func(t *testing.T, dir string) {
			run(t, dir, "switch", "--detach", "feature")
			write(t, dir, "new.txt", "new\n")
		}},
		{name: "carried user edits", want: []string{"new.txt"}, setup: func(t *testing.T, dir string) {
			write(t, dir, "hello.go", "user edit\n")
			write(t, dir, "notes.txt", "user notes\n")
		}, act: func(t *testing.T, dir string) {
			run(t, dir, "switch", "feature")
			write(t, dir, "new.txt", "new\n")
		}},
		{name: "converted line endings", want: []string{"feature.txt"}, setup: func(t *testing.T, dir string) {
			run(t, dir, "config", "core.autocrlf", "true")
		}, act: func(t *testing.T, dir string) {
			run(t, dir, "switch", "feature")
			write(t, dir, "feature.txt", "feature\r\nagent\r\n")
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			dir := repo(t)
			run(t, dir, "branch", "feature")
			write(t, dir, "main.txt", "main\n")
			run(t, dir, "add", ".")
			run(t, dir, "commit", "-m", "Main work")
			run(t, dir, "switch", "feature")
			write(t, dir, "feature.txt", "feature\n")
			write(t, dir, "other.txt", "other\n")
			run(t, dir, "add", ".")
			run(t, dir, "commit", "-m", "Feature work")
			run(t, dir, "switch", "main")
			if test.setup != nil {
				test.setup(t, dir)
			}
			before := auditCheckpoint(t, dir, "before")
			test.act(t, dir)
			after := auditCheckpoint(t, dir, "after")

			if got := turnFilePaths(after.Files); !slices.Equal(got, append([]string{}, test.want...)) {
				t.Errorf("turn files %v, want %v", got, test.want)
			}
			query := Query{Repo: dir, Mode: "turn", Base: before.Commit, Head: after.Commit}
			status, err := Status(query)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(turnFilePaths(status.Files), turnFilePaths(after.Files)) {
				t.Errorf("comparison files %v, turn files %v", turnFilePaths(status.Files), turnFilePaths(after.Files))
			}
			if !slices.Contains(test.want, "feature.txt") {
				return
			}
			for _, file := range after.Files {
				if file.Path == "feature.txt" && (file.Added != 1 || file.Deleted != 0) {
					t.Errorf("feature.txt +%d -%d, want +1 -0", file.Added, file.Deleted)
				}
			}
			query.Path = "feature.txt"
			inputs, err := readReviewInputs(dir, false)
			if err != nil {
				t.Fatal(err)
			}
			data, err := inputs.review("diff", query)
			if err != nil {
				t.Fatal(err)
			}
			added := 0
			for _, line := range data.(Diff).Lines {
				if line.Kind == "add" {
					added++
					if !strings.Contains(line.Text, "agent") {
						t.Errorf("unexpected added line %q", line.Text)
					}
				}
			}
			if added != 1 {
				t.Errorf("%d added lines in the diff, want 1", added)
			}
		})
	}
}
