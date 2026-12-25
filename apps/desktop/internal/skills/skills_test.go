package skills

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func write(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
}

func document(name, description string) string {
	return "---\nname: " + name + "\ndescription: " + description + "\n---\n\n# Body\n"
}

func homes(t *testing.T) (Source, Source) {
	t.Helper()
	root := t.TempDir()
	return Source{ID: "home:agents", Folder: "agents", Path: filepath.Join(root, ".agents", "skills"), Kind: KindHome, Agents: []string{"codex"}, Writable: true},
		Source{ID: "home:claude", Folder: "claude", Path: filepath.Join(root, ".claude", "skills"), Kind: KindHome, Agents: []string{"claude"}, Writable: true}
}

func names(catalog Catalog) []string {
	result := []string{}
	for _, skill := range catalog.Skills {
		result = append(result, skill.Name)
	}
	return result
}

func TestScanFindsNestedAndManagedSkills(t *testing.T) {
	agents, missing := homes(t)
	write(t, filepath.Join(agents.Path, "review", fileName), document("review", "Review code"))
	write(t, filepath.Join(agents.Path, "review", "nested", fileName), document("inner", "Part of review"))
	write(t, filepath.Join(agents.Path, ".system", "builtin", fileName), document("builtin", "Bundled"))
	write(t, filepath.Join(agents.Path, "synced", "bucket", "docs", fileName), document("docs", "Synced"))
	write(t, filepath.Join(agents.Path, ".trash", "old", fileName), document("old", "Deleted"))
	write(t, filepath.Join(agents.Path, "plain", fileName), "No metadata")
	catalog := Scan([]Source{agents, missing})
	if got := names(catalog); !slices.Equal(got, []string{"builtin", "docs", "plain", "review"}) {
		t.Fatalf("skills = %v", got)
	}
	for _, skill := range catalog.Skills {
		if want := skill.Name == "builtin" || skill.Name == "docs"; skill.Managed != want {
			t.Fatalf("%s managed = %v", skill.Name, skill.Managed)
		}
	}
	if source := catalog.Sources[0]; !source.Exists || source.Count != 4 {
		t.Fatalf("source = %+v", source)
	}
	if catalog.Sources[1].Exists {
		t.Fatal("a missing folder was reported as existing")
	}
}

func TestScanReadsInstalledPlugins(t *testing.T) {
	root := t.TempDir()
	codex := filepath.Join(root, "codex [1]")
	old := filepath.Join(codex, "market", "charts", "1.0.0")
	write(t, filepath.Join(old, "skills", "plot", fileName), document("plot-old", "Old"))
	write(t, filepath.Join(codex, "market", "charts", "1.1.0", "skills", "plot", fileName), document("plot", "Current"))
	past := time.Unix(0, 0)
	if err := os.Chtimes(old, past, past); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(filepath.Join(codex, "market", "charts", "1.1.0", "skills", "plot", fileName), past, past); err != nil {
		t.Fatal(err)
	}
	claude := filepath.Join(root, "claude")
	installed := filepath.Join(claude, "cache", "tools", "1")
	write(t, filepath.Join(installed, "skills", "lint", fileName), document("lint", "Lint"))
	write(t, filepath.Join(claude, "marketplaces", "all", "skills", "unused", fileName), document("unused", "Not installed"))
	write(t, filepath.Join(claude, "installed_plugins.json"), `{"version":2,"plugins":{"tools@all":[{"installPath":"`+filepath.ToSlash(installed)+`"}]}}`)
	catalog := Scan([]Source{
		{ID: "plugin:claude", Folder: "claude-plugins", Path: claude, Kind: KindPlugin, Agents: []string{"claude"}},
		{ID: "plugin:codex", Folder: "codex-plugins", Path: codex, Kind: KindPlugin, Agents: []string{"codex"}},
	})
	if got := names(catalog); !slices.Equal(got, []string{"lint", "plot"}) {
		t.Fatalf("skills = %v", got)
	}
	if skill := catalog.Skills[1]; skill.Plugin != "charts" || !skill.Managed || skill.Updated != "" {
		t.Fatalf("plugin skill = %+v", skill)
	}
}

func TestCreateSharesOneSkillBetweenAgents(t *testing.T) {
	agents, claude := homes(t)
	path, err := Create("release-notes", `Use for: "release" notes`, "Write them.", []Source{agents, claude})
	if err != nil {
		t.Fatal(err)
	}
	catalog := Scan([]Source{claude, agents})
	if len(catalog.Skills) != 1 {
		t.Fatalf("skills = %+v", catalog.Skills)
	}
	skill := catalog.Skills[0]
	if skill.Path != path || skill.Description != `Use for: "release" notes` || len(skill.Agents) != 2 || len(skill.Locations) != 2 {
		t.Fatalf("skill = %+v", skill)
	}
	data, err := os.ReadFile(filepath.Join(claude.Path, "release-notes", fileName))
	if err != nil || Validate(string(data)) != nil {
		t.Fatalf("content = %q, %v", data, err)
	}
	if _, err := Create("release-notes", "Again", "", []Source{claude}); err == nil {
		t.Fatal("an existing skill was replaced")
	}
	for _, name := range []string{"", "../escape", "Upper Case", ".hidden"} {
		if _, err := Create(name, "Bad", "", []Source{agents}); err == nil {
			t.Fatalf("name %q was accepted", name)
		}
	}
	var trashed []string
	if err := Remove(skill, func(dir string) error {
		trashed = append(trashed, dir)
		return os.RemoveAll(dir)
	}); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(trashed, []string{filepath.Join(agents.Path, "release-notes")}) {
		t.Fatalf("trashed = %v", trashed)
	}
	if _, err := os.Lstat(filepath.Join(claude.Path, "release-notes")); !os.IsNotExist(err) {
		t.Fatalf("link remained: %v", err)
	}
}

func TestRemoveKeepsLinkedFolderAndManagedSkills(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("requires symbolic links")
	}
	agents, _ := homes(t)
	outside := filepath.Join(t.TempDir(), "work")
	write(t, filepath.Join(outside, fileName), document("work", "Development copy"))
	if err := os.MkdirAll(agents.Path, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(agents.Path, "work")); err != nil {
		t.Fatal(err)
	}
	forbidden := func(dir string) error {
		t.Fatalf("trashed %s", dir)
		return nil
	}
	skill := Scan([]Source{agents}).Skills[0]
	if err := Remove(skill, forbidden); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(outside, fileName)); err != nil {
		t.Fatal(err)
	}
	if len(Scan([]Source{agents}).Skills) != 0 {
		t.Fatal("the link was not removed")
	}
	skill.Managed = true
	if err := Remove(skill, forbidden); err == nil {
		t.Fatal("a managed skill was removed")
	}
}

func TestInstallCopiesFilesAndRejectsLinks(t *testing.T) {
	agents, _ := homes(t)
	checkout := t.TempDir()
	source := filepath.Join(checkout, "skills", "report")
	write(t, filepath.Join(source, fileName), document("report", "Build a report"))
	write(t, filepath.Join(source, "scripts", "run.sh"), "echo ok\n")
	if err := os.Chmod(filepath.Join(source, "scripts", "run.sh"), 0755); err != nil {
		t.Fatal(err)
	}
	found, err := Candidates(checkout, "")
	if err != nil || len(found) != 1 || found[0].ID != "skills/report" || !strings.Contains(found[0].Content, "# Body") {
		t.Fatalf("candidates = %+v, %v", found, err)
	}
	if _, err := Candidates(checkout, "missing"); err == nil {
		t.Fatal("a missing folder was accepted")
	}
	if _, err := Install(source, []Source{agents}); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(agents.Path, "report", "scripts", "run.sh"))
	if err != nil || runtime.GOOS != "windows" && info.Mode()&0100 == 0 {
		t.Fatalf("script = %v, %v", info, err)
	}
	if runtime.GOOS == "windows" {
		return
	}
	linked := filepath.Join(checkout, "skills", "linked")
	write(t, filepath.Join(linked, fileName), document("linked", "Has a link"))
	if err := os.Symlink("/etc/passwd", filepath.Join(linked, "data")); err != nil {
		t.Fatal(err)
	}
	if _, err := Install(linked, []Source{agents}); err == nil {
		t.Fatal("a link was installed")
	}
	entries, err := os.ReadDir(agents.Path)
	if err != nil || len(entries) != 1 {
		t.Fatalf("leftovers = %v, %v", entries, err)
	}
}

func TestParseRemote(t *testing.T) {
	for link, want := range map[string]Remote{
		"owner/repo":                                         {URL: "https://github.com/owner/repo"},
		"https://github.com/owner/repo.git":                  {URL: "https://github.com/owner/repo.git"},
		"github.com/owner/repo/tree/main/a/b":                {URL: "https://github.com/owner/repo", Ref: "main", Path: "a/b"},
		"https://github.com/owner/repo/blob/main/a/SKILL.md": {URL: "https://github.com/owner/repo", Ref: "main", Path: "a"},
		"https://github.com/owner/repo/blob/main/SKILL.md":   {URL: "https://github.com/owner/repo", Ref: "main"},
		"https://gitlab.com/group/sub/repo/-/tree/dev/a":     {URL: "https://gitlab.com/group/sub/repo", Ref: "dev", Path: "a"},
	} {
		if got, err := ParseRemote(link); err != nil || got != want {
			t.Errorf("%s = %+v, %v", link, got, err)
		}
	}
	for _, link := range []string{"", "repo", "http://github.com/a/b", "file:///tmp/repo", "ext::sh -c id", "https://user:key@github.com/a/b", "https://github.com/a/b/issues", "https://github.com/a/b/tree/--upload-pack/x", "https://github.com/a/b/tree/main/../../x"} {
		if got, err := ParseRemote(link); err == nil {
			t.Errorf("%s was accepted as %+v", link, got)
		}
	}
}

func TestValidate(t *testing.T) {
	if err := Validate(strings.ReplaceAll(document("ok", "Works"), "\n", "\r\n")); err != nil {
		t.Fatal(err)
	}
	for _, content := range []string{"", "# Title", "---\nname: a\n", "---\nname: a\n---\n", document("a", "b: c: d")} {
		if Validate(content) == nil {
			t.Errorf("%q was accepted", content)
		}
	}
	if meta, _ := Parse(document("a", "b: c: d")); meta.Description != "b: c: d" {
		t.Fatalf("metadata = %+v", meta)
	}
}
