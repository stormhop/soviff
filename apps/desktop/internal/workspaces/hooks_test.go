package workspaces

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestHookParsing(t *testing.T) {
	for _, raw := range []string{"scripts: {setup: a, setup: b}", "unused: [{x: 0, x: 1}]", "[1,2]", "foo: &a [*a]", strings.Repeat("x", configLimit+1), "a: &a [0]\nb: [" + strings.Repeat("*a,", 101) + "]", "scripts: 1\n---\nscripts: 2"} {
		if _, err := parseHooks([]byte(raw)); err == nil {
			t.Fatalf("Accepted invalid YAML (length %d)", len(raw))
		}
	}
	raw := "defaults: &defaults {setup: ok, archive: 123}\nscripts: {<<: *defaults}\ndefaultTabs: [{title: Tab, color: '#xyz', command: 4}]\nworktree: {sharedDirectories: ['./foo/', foo, '../bad', 'C:/bad']}\nissueCommand: '" + strings.Repeat("x", 65537) + "'"
	h, err := parseHooks([]byte(raw))
	if err != nil || h.Setup != "ok" || h.Archive != "" || h.IssueCommand != "" || len(h.Tabs) != 1 || h.Tabs[0].Command != "" || h.Tabs[0].Color != "" || len(h.Shared) != 1 || h.Shared[0] != "foo" {
		t.Fatal(h, err)
	}
	h, err = parseHooks([]byte("defaultTabs:\n" + strings.Repeat("  - {title: tab}\n", 257)))
	if err != nil || len(h.Tabs) != 0 {
		t.Fatal(err)
	}
}
func TestIncludeAndShareOrder(t *testing.T) {
	root, dst := t.TempDir(), t.TempDir()
	root, _ = filepath.EvalSymlinks(root)
	if out, err := exec.Command("git", "init", "-q", root).CombinedOutput(); err != nil {
		t.Fatal(string(out))
	}
	put := func(path, text string) {
		if err := os.WriteFile(path, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	put(filepath.Join(root, ".gitignore"), "personal/\ncache/\n.env\n")
	for _, name := range []string{"personal", "cache"} {
		if err := os.Mkdir(filepath.Join(root, name), 0700); err != nil {
			t.Fatal(err)
		}
		put(filepath.Join(root, name, "x"), "initial")
	}
	put(filepath.Join(root, ".env"), "initial")
	put(filepath.Join(root, "public"), "public")
	put(filepath.Join(root, ".worktreeinclude"), "cache/x\n.env\npublic\n../bad\n")
	_, err := ApplyPaths(context.Background(), root, dst, []string{"personal"}, []string{"personal", "cache"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Readlink(filepath.Join(dst, "cache")); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Readlink(filepath.Join(dst, "personal")); err == nil {
		t.Fatal("Settings path was linked")
	}
	put(filepath.Join(root, ".env"), "changed")
	b, err := os.ReadFile(filepath.Join(dst, ".env"))
	if err != nil || string(b) != "initial" {
		t.Fatal(string(b), err)
	}
	if _, err = os.Stat(filepath.Join(dst, "public")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	bgt := copyBudget{entries: 1}
	if _, err := measure(context.Background(), filepath.Join(root, "personal"), &bgt); !errors.Is(err, errBudget) {
		t.Fatal(err)
	}
}

func TestEffectiveHookSources(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "soviff.yaml"), []byte("scripts: {setup: shared}\ndefaultTabs: [{title: First, command: first}, {command: second}]"), 0600); err != nil {
		t.Fatal(err)
	}
	p := model.Project{LocalSetup: "local"}
	h, err := EffectiveHooks(p, root, false)
	if err != nil || h.Setup != "local" || h.Tabs[1].Command != "" {
		t.Fatal(h, err)
	}
	p.CommandSourcePolicy = "run-both"
	h, err = EffectiveHooks(p, root, true)
	if err != nil || h.Setup != "shared\nlocal" || h.Tabs[0].Command != "" || h.Tabs[1].Command != "second" {
		t.Fatal(h, err)
	}
	other, err := EffectiveHooks(p, root, false)
	if err != nil || other.Hash == h.Hash {
		t.Fatal("Unexpected shared trust", err)
	}
}

func TestArchiveTrust(t *testing.T) {
	shared := Hooks{Archive: "rm -rf build"}
	hash := ArchiveHash(shared.Archive)
	if ArchiveTrusted(model.Project{}, shared, nil) {
		t.Fatal("shared archive script trusted by default")
	}
	if !ArchiveTrusted(model.Project{TrustedArchiveHash: hash}, shared, nil) || !ArchiveTrusted(model.Project{}, shared, []string{hash}) {
		t.Fatal("approved archive script rejected")
	}
	if ArchiveTrusted(model.Project{TrustedArchiveHash: ArchiveHash("echo old")}, shared, nil) {
		t.Fatal("changed archive script kept old trust")
	}
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "soviff.yaml"), []byte("scripts: {archive: 'shared'}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	local, err := EffectiveHooks(model.Project{LocalArchive: "mine"}, root, false)
	if err != nil || local.Archive != "mine" || !ArchiveTrusted(model.Project{}, local, nil) {
		t.Fatal(local, err)
	}
	both, err := EffectiveHooks(model.Project{LocalArchive: "mine", CommandSourcePolicy: "run-both"}, root, false)
	if err != nil || ArchiveTrusted(model.Project{}, both, nil) {
		t.Fatal(both, err)
	}
}

func TestSetupPolicyAndEmptyTrust(t *testing.T) {
	root := t.TempDir()
	p := model.Project{}
	hooks, err := EffectiveHooks(p, root, false)
	if err != nil || hooks.Hash != "" || hooks.Policy != "start-immediately" {
		t.Fatal(hooks, err)
	}
	writeConfig := func(data string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, "soviff.yaml"), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	writeConfig("setupAgentStartupPolicy: wait-for-setup\ndefaultTabs: [{title: Logs}]\n")
	hooks, err = EffectiveHooks(p, root, false)
	if err != nil || hooks.Hash != "" || hooks.Policy != "wait-for-setup" {
		t.Fatal(hooks, err)
	}
	p.SetupAgentStartupPolicy = "start-immediately"
	hooks, err = EffectiveHooks(p, root, false)
	if err != nil || hooks.Policy != "start-immediately" {
		t.Fatal(hooks, err)
	}
	writeConfig("scripts: [")
	if _, err := EffectiveHooks(p, root, false); err == nil {
		t.Fatal("invalid configuration must be reported")
	}
	p.CommandSourcePolicy = "local-only"
	p.LocalSetup = "echo setup"
	p.LocalArchive = "echo archive"
	hooks, err = EffectiveHooks(p, root, false)
	if err != nil || hooks.Warning == "" || hooks.Hash == "" || hooks.Setup != p.LocalSetup || hooks.Archive != p.LocalArchive || !hooks.ArchiveLocal {
		t.Fatal(hooks, err)
	}
}
