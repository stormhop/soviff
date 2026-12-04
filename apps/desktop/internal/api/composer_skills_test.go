package api

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestWorkspaceSkillNames(t *testing.T) {
	root := t.TempDir()
	for _, path := range []string{".agents/skills/report/SKILL.md", ".codex/skills/report/SKILL.md", ".claude/skills/review/SKILL.md", ".agents/skills/partial/README"} {
		file := filepath.Join(root, path)
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for kind, want := range map[string][]string{"claude": {"review"}, "codex": {"report"}, "fake": {}} {
		got, err := workspaceSkillNames(root, kind)
		if err != nil || !slices.Equal(got, want) {
			t.Fatalf("%s: got %v, want %v: %v", kind, got, want, err)
		}
	}
}
