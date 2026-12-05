package api

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/cliruntime"
)

func writeCLI(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"), 0700); err != nil {
		t.Fatal(err)
	}
}

func TestAgentExecutableFollowsManagedRuntimeOrder(t *testing.T) {
	if !cliruntime.Supported("codex") {
		t.Skip("Managed runtimes are supported on macOS")
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	writeCLI(t, filepath.Join(home, "Library", "Application Support", "orca", "agent-runtimes", "codex", "0.174.0", "bin", "codex"))
	writeCLI(t, filepath.Join(home, "Library", "Application Support", "Claude", "claude-code", "2.1.0", "claude.app", "Contents", "MacOS", "claude"))

	external := t.TempDir()
	t.Setenv("PATH", "/usr/bin:/bin")
	state := t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	h := &Harness{cliRuntime: cliruntime.New(ctx, state, nil)}
	codex := Provider{ID: "codex", Kind: "codex", Binary: "codex"}
	claude := Provider{ID: "claude", Kind: "claude", Binary: "claude"}

	for _, p := range []Provider{codex, claude} {
		if path, err := h.agentExecutable(p); err == nil && strings.HasPrefix(path, home) {
			t.Fatalf("%s resolved to another app's copy %s", p.Kind, path)
		}
	}

	writeCLI(t, filepath.Join(external, "codex"))
	t.Setenv("PATH", external+":/usr/bin:/bin")
	if path, err := h.agentExecutable(codex); err != nil || path != filepath.Join(external, "codex") {
		t.Fatalf("external codex = %q, %v", path, err)
	}
	if !h.externalCLI("codex") {
		t.Fatal("codex on PATH is not reported as external")
	}

	root := filepath.Join(state, "agent-runtimes", "codex")
	managed := filepath.Join(root, "0.175.0--test", "bin", "codex")
	writeCLI(t, managed)
	if err := os.Symlink("0.175.0--test", filepath.Join(root, "current")); err != nil {
		t.Fatal(err)
	}
	if path, err := h.agentExecutable(codex); err != nil || path != managed {
		t.Fatalf("managed codex = %q, %v", path, err)
	}

	custom := filepath.Join(t.TempDir(), "my-codex")
	writeCLI(t, custom)
	if path, err := h.agentExecutable(Provider{ID: "codex", Kind: "codex", Binary: custom}); err != nil || path != custom {
		t.Fatalf("custom codex = %q, %v", path, err)
	}

	t.Setenv("PATH", filepath.Dir(managed)+":/usr/bin:/bin")
	if h.externalCLI("codex") {
		t.Fatal("Hunklo's own copy is reported as external")
	}
	if dirs := h.managedCLIPath(); !slices.Equal(dirs, []string{filepath.Dir(managed)}) {
		t.Fatalf("managed path = %v", dirs)
	}
}

func TestManagedPathEnvironmentAppendsAfterUserPath(t *testing.T) {
	if env := managedPathEnvironment("/usr/bin", nil); env != nil {
		t.Fatalf("env without managed runtimes = %v", env)
	}
	got := managedPathEnvironment("/opt/homebrew/bin:/usr/bin:/managed/codex", []string{"/managed/claude", "/managed/codex"})
	want := []string{
		"PATH=/opt/homebrew/bin:/usr/bin:/managed/codex:/managed/claude",
		"HUNKLO_MANAGED_AGENT_PATH=/managed/claude:/managed/codex",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("env = %v", got)
	}
}

func TestCodingAgentsCatalogAndUpdateFields(t *testing.T) {
	saved := []Provider{
		{ID: "codex", Name: "Codex CLI", Kind: "codex", Binary: "codex"},
		{ID: "cursor", Name: "Cursor", Kind: "acp", Binary: "cursor-agent"},
		{ID: "opencode", Name: "OpenCode", Kind: "acp", Binary: "opencode"},
		{ID: "gemini", Name: "Gemini", Kind: "acp", Binary: "gemini"},
	}
	loaded := loadCodingAgents(saved)
	ids := make([]string, len(loaded))
	for i, p := range loaded {
		ids[i] = p.ID
	}
	want := []string{"codex", "claude", "antigravity"}
	if !slices.Equal(ids, want) {
		t.Fatalf("loaded providers = %v, want %v", ids, want)
	}
	if loaded[0].Name != "Codex" {
		t.Fatalf("codex name = %q, want Codex", loaded[0].Name)
	}

	dir := t.TempDir()
	h := &Harness{
		store:     &Store{Dir: dir},
		providers: loaded,
	}
	if err := h.updateAgent("codex", []byte(`{"importDir":"~/custom-codex"}`)); err != nil {
		t.Fatal(err)
	}
	if h.providers[0].ImportDir != "~/custom-codex" {
		t.Fatalf("updated codex = %+v", h.providers[0])
	}
	if err := h.updateAgent("codex", []byte(`{"importDir":""}`)); err != nil {
		t.Fatal(err)
	}
	if h.providers[0].ImportDir != "" {
		t.Fatalf("reset codex = %+v", h.providers[0])
	}
}
