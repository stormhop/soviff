package api

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/skills"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestSkillsRoutes(t *testing.T) {
	home := t.TempDir()
	testcli.SetHome(t, home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("CODEX_HOME", "")
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h}
	call := func(route string, req Request) any {
		t.Helper()
		value, err := a.skillsRoute(context.Background(), route, req)
		if err != nil {
			t.Fatalf("%s: %v", route, err)
		}
		return value
	}
	fails := func(route string, req Request) {
		t.Helper()
		if _, err := a.skillsRoute(context.Background(), route, req); err == nil {
			t.Fatalf("%s succeeded", route)
		}
	}
	root, err := Root(repo(t))
	if err != nil {
		t.Fatal(err)
	}
	add := Request{}
	add.Path = root
	value, err := a.workspaceRoute("project/add", add)
	if err != nil {
		t.Fatal(err)
	}
	project := value.(model.Project)

	path := call("skills/create", Request{Name: "review", Text: "Review code", IDs: []string{project.ID + ":claude"}}).(string)
	if path != filepath.Join(root, ".claude", "skills", "review", "SKILL.md") {
		t.Fatalf("path = %s", path)
	}
	fails("skills/create", Request{Name: "other", Text: "Other", IDs: []string{"plugin:codex"}})
	fails("skills/create", Request{Name: "other", Text: "Other", IDs: []string{"home:codex", "unknown"}})

	target := Request{}
	target.Path = path
	file := call("skills/read", target).(editorFile)
	save := Request{Content: strings.Replace(file.Content, "Review code", "Review Go code", 1), ExpectedMtime: file.Mtime}
	save.Path = path
	call("skills/save", save)
	fails("skills/save", save)
	catalog := call("skills/list", Request{}).(skills.Catalog)
	if len(catalog.Skills) != 1 || catalog.Skills[0].Description != "Review Go code" || catalog.Skills[0].ProjectID != project.ID {
		t.Fatalf("catalog = %+v", catalog.Skills)
	}

	secret := filepath.Join(home, "secret.md")
	if err := os.WriteFile(secret, []byte("private"), 0600); err != nil {
		t.Fatal(err)
	}
	outside := Request{Content: file.Content}
	outside.Path = secret
	for _, route := range []string{"skills/read", "skills/save", "skills/reveal", "skills/delete"} {
		fails(route, outside)
	}
}

func TestSkillsInstallUsesPreviewedFiles(t *testing.T) {
	home := t.TempDir()
	testcli.SetHome(t, home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	previous := cloneSkills
	t.Cleanup(func() { cloneSkills = previous })
	checkout := ""
	cloneSkills = func(_ context.Context, remote skills.Remote, dest string) error {
		checkout = dest
		for _, name := range []string{"one", "two"} {
			dir := filepath.Join(dest, "skills", name)
			if err := os.MkdirAll(dir, 0700); err != nil {
				return err
			}
			if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: "+name+"\ndescription: Test\n---\n"), 0600); err != nil {
				return err
			}
		}
		return nil
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h}
	preview, err := a.previewSkills(context.Background(), "owner/repo")
	if err != nil || len(preview.Skills) != 2 {
		t.Fatalf("preview = %+v, %v", preview, err)
	}
	install := func(id string, paths ...string) (skillInstallResult, error) {
		value, err := a.skillsRoute(context.Background(), "skills/install", Request{ID: id, Paths: paths, IDs: []string{"home:claude"}})
		if err != nil {
			return skillInstallResult{}, err
		}
		return value.(skillInstallResult), nil
	}
	if _, err := install(preview.ID, "../../escape"); err == nil {
		t.Fatal("an unknown folder was installed")
	}
	if _, err := install("stale", "skills/one"); err == nil {
		t.Fatal("a stale preview was installed")
	}
	taken := filepath.Join(home, ".claude", "skills", "two")
	if err := os.MkdirAll(taken, 0700); err != nil {
		t.Fatal(err)
	}
	result, err := install(preview.ID, "skills/one", "skills/two")
	if err != nil || len(result.Installed) != 1 || result.Failed["skills/two"] == "" {
		t.Fatalf("result = %+v, %v", result, err)
	}
	if err := os.Remove(taken); err != nil {
		t.Fatal(err)
	}
	if result, err = install(preview.ID, "skills/two"); err != nil || len(result.Failed) != 0 {
		t.Fatalf("retry = %+v, %v", result, err)
	}
	if _, err := os.Stat(checkout); !os.IsNotExist(err) {
		t.Fatalf("download remained: %v", err)
	}
}
