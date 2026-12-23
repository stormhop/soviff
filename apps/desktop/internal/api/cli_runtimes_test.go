package api

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/cliruntime"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func writeCLI(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS == "windows" && filepath.Ext(path) == "" {
		path += ".exe"
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"), 0700); err != nil {
		t.Fatal(err)
	}
}

func testExecutable(path string) string {
	if runtime.GOOS == "windows" && filepath.Ext(path) == "" {
		return path + ".exe"
	}
	return path
}

func testPathList(paths ...string) string {
	return strings.Join(paths, string(os.PathListSeparator))
}

func writeRuntimePointer(t *testing.T, root, generation string) {
	t.Helper()
	if err := os.MkdirAll(root, 0700); err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS == "windows" {
		if err := os.WriteFile(filepath.Join(root, "current.txt"), []byte(generation), 0600); err != nil {
			t.Fatal(err)
		}
		return
	}
	if err := os.Symlink(generation, filepath.Join(root, "current")); err != nil {
		t.Fatal(err)
	}
}

func TestAgentExecutableFollowsManagedRuntimeOrder(t *testing.T) {
	home := t.TempDir()
	testcli.SetHome(t, home)
	writeCLI(t, filepath.Join(home, "Library", "Application Support", "OtherApp", "agent-runtimes", "codex", "0.174.0", "bin", "codex"))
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
	pathName := testExecutable(filepath.Join(external, "codex"))
	t.Setenv("PATH", testPathList(external, os.Getenv("PATH")))
	if path, err := h.agentExecutable(codex); err != nil || path != pathName {
		t.Fatalf("external codex = %q, %v", path, err)
	}
	if !h.externalCLI("codex") {
		t.Fatal("codex on PATH is not reported as external")
	}

	root := filepath.Join(state, "agent-runtimes", "codex")
	managed := filepath.Join(root, "0.175.0--test", "bin", "codex")
	if runtime.GOOS == "windows" {
		managed += ".exe"
	}
	writeCLI(t, managed)
	writeRuntimePointer(t, root, "0.175.0--test")
	if path, err := h.agentExecutable(codex); err != nil || path != managed {
		t.Fatalf("managed codex = %q, %v", path, err)
	}

	custom := testExecutable(filepath.Join(t.TempDir(), "my-codex"))
	writeCLI(t, custom)
	if path, err := h.agentExecutable(Provider{ID: "codex", Kind: "codex", Binary: custom}); err != nil || path != custom {
		t.Fatalf("custom codex = %q, %v", path, err)
	}

	t.Setenv("PATH", testPathList(filepath.Dir(managed), os.Getenv("PATH")))
	if h.externalCLI("codex") {
		t.Fatal("Soviff's own copy is reported as external")
	}
	if dirs := h.managedCLIPath(); !slices.Equal(dirs, []string{filepath.Dir(managed)}) {
		t.Fatalf("managed path = %v", dirs)
	}
}

func TestManagedRipgrepAvailableToAntigravityAfterUserTools(t *testing.T) {
	state := t.TempDir()
	h := &Harness{cliRuntime: cliruntime.New(t.Context(), state, nil)}
	root := filepath.Join(state, "agent-runtimes", "codex")
	generation := "0.178.0--test"
	dir := filepath.Join(root, generation, "codex-path")
	writeCLI(t, filepath.Join(root, generation, "bin", "codex"))
	writeRuntimePointer(t, root, generation)
	p := Provider{Kind: "acp", ID: "antigravity", Binary: "agy"}
	user := t.TempDir()
	t.Setenv("PATH", user)
	path := func() string {
		value, _ := envValue(h.providerCLIEnvironment(p, "agy"), "PATH")
		return value
	}
	if strings.Contains(path(), dir) {
		t.Fatal("missing rg directory added")
	}
	writeCLI(t, filepath.Join(dir, "rg"))
	parts := filepath.SplitList(path())
	if parts[0] != user || parts[len(parts)-1] != dir || !slices.Contains(h.managedCLIPath(), dir) {
		t.Fatal(parts)
	}
	t.Setenv("PATH", testPathList(user, dir))
	if strings.Count(path(), dir) != 1 {
		t.Fatal(path())
	}
	p.Env = map[string]string{"PATH": user}
	if path() != user {
		t.Fatal(path())
	}
}

func TestManagedPathEnvironmentAppendsAfterUserPath(t *testing.T) {
	if env := managedPathEnvironment("/usr/bin", nil); env != nil {
		t.Fatalf("env without managed runtimes = %v", env)
	}
	got := managedPathEnvironment(testPathList("/opt/homebrew/bin", "/usr/bin", "/managed/codex"), []string{"/managed/claude", "/managed/codex"})
	want := []string{
		"PATH=" + testPathList("/opt/homebrew/bin", "/usr/bin", "/managed/codex", "/managed/claude"),
		"SOVIFF_MANAGED_AGENT_PATH=" + testPathList("/managed/claude", "/managed/codex"),
	}
	if !slices.Equal(got, want) {
		t.Fatalf("env = %v", got)
	}
}

func TestWindowsEnvironmentReplacesKeysWithoutCaseDuplicates(t *testing.T) {
	base := []string{"Path=C:\\Windows\\System32", "USERPROFILE=C:\\Users\\Test", "TEMP=C:\\Temp"}
	overrides := []string{`path=C:\Duplicate`, `PATH=C:\Soviff;C:\Windows\System32`, "NO_COLOR=1"}
	got := windowsEnvironment(base, overrides)
	want := []string{"USERPROFILE=C:\\Users\\Test", "TEMP=C:\\Temp", "PATH=C:\\Soviff;C:\\Windows\\System32", "NO_COLOR=1"}
	if !slices.Equal(got, want) {
		t.Fatalf("environment = %q, want %q", got, want)
	}
}

func TestTerminalLoginCommandPreservesNativeExecutableAndArguments(t *testing.T) {
	binary := filepath.Join("C:\\Users\\Test User", "AppData", "Local", "Programs", "agy.exe")
	args := []string{"acp", "--login", "one value", "&"}
	overrides := []string{"GEMINI_HOME=C:\\Users\\Test User\\Gemini", "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true"}
	command, commandArgs := terminalLoginCommand(binary, args, overrides)
	if runtime.GOOS != "windows" {
		if command != "/usr/bin/env" || !slices.Equal(commandArgs, append(append(overrides, binary), args...)) {
			t.Fatalf("terminal login = %q %q", command, commandArgs)
		}
		return
	}
	if command != "powershell.exe" || len(commandArgs) != 5 || commandArgs[3] != "-Command" {
		t.Fatalf("terminal login command = %q %q", command, commandArgs)
	}
	if strings.Contains(commandArgs[4], binary) || strings.Contains(commandArgs[4], "one value") {
		t.Fatal("terminal login values were interpolated into PowerShell source")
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

func TestCLIAgentsIncludesExternalAntigravityAndSkipsManaged(t *testing.T) {
	external := t.TempDir()
	writeCLI(t, filepath.Join(external, "agy"))
	t.Setenv("PATH", testPathList(external, os.Getenv("PATH")))

	state := t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	h := &Harness{
		cliRuntime: cliruntime.New(ctx, state, nil),
		providers: []Provider{
			{ID: "antigravity", Name: "Antigravity", Kind: "acp", Binary: "agy"},
			{ID: "cursor", Name: "Cursor", Kind: "acp", Binary: "cursor-agent"},
		},
	}

	agents, err := h.cliAgents()
	if err != nil {
		t.Fatal(err)
	}
	if len(agents) != 1 || agents[0].ID != "antigravity" || agents[0].Kind != "antigravity" || agents[0].Binary != "agy" {
		t.Fatalf("external cliAgents = %+v", agents)
	}

	// Installing a managed agy runtime hands updates over to cliruntime.
	root := filepath.Join(state, "agent-runtimes", "agy")
	managed := filepath.Join(root, "1.5.25--test", "agy.exe")
	if runtime.GOOS != "windows" {
		managed = filepath.Join(root, "1.5.25--test", "agy")
	}
	writeCLI(t, managed)
	writeRuntimePointer(t, root, "1.5.25--test")

	agents, err = h.cliAgents()
	if err != nil {
		t.Fatal(err)
	}
	if len(agents) != 0 {
		t.Fatalf("expected managed agy to be skipped by cliAgents, got %+v", agents)
	}

	// Overriding binary to a custom path returns it to cliAgents.
	custom := testExecutable(filepath.Join(t.TempDir(), "agy"))
	writeCLI(t, custom)
	h.providers[0].Binary = custom
	agents, err = h.cliAgents()
	if err != nil {
		t.Fatal(err)
	}
	if len(agents) != 1 || agents[0].Binary != custom {
		t.Fatalf("custom binary cliAgents = %+v", agents)
	}
}

func TestCheckManagedCLIsRunsWhenExternalAlsoExists(t *testing.T) {
	external := t.TempDir()
	writeCLI(t, filepath.Join(external, "agy"))
	t.Setenv("PATH", testPathList(external, os.Getenv("PATH")))

	state := t.TempDir()
	root := filepath.Join(state, "agent-runtimes", "agy")
	managed := filepath.Join(root, "1.5.25--test", "agy.exe")
	if runtime.GOOS != "windows" {
		managed = filepath.Join(root, "1.5.25--test", "agy")
	}
	writeCLI(t, managed)
	writeRuntimePointer(t, root, "1.5.25--test")

	ctx, cancel := context.WithCancel(context.Background())
	// Cancel context after starting so Start would fail only if called; use an uncanceled
	// child context with immediate cancel in Start check via Operation counter.
	defer cancel()
	h := &Harness{
		cliRuntime: cliruntime.New(ctx, state, nil),
	}
	if !h.externalCLI("agy") {
		t.Fatal("expected external agy to be detected")
	}
	// Pre-cancel after verifying Start is invoked so no real network download happens.
	h.checkManagedCLIs()
	status := h.cliRuntime.Status("agy")
	cancel()
	h.cliRuntime.Wait()
	if status.Operation == "" {
		t.Fatal("checkManagedCLIs skipped managed agy because external agy exists on PATH")
	}
}

func TestWindowsEnvironmentUsesLastAccountProfile(t *testing.T) {
	got := windowsEnvironment([]string{"CodeX_Home=old", "LANG=en", "CODEX_HOME=managed"}, nil)
	if !slices.Equal(got, []string{"LANG=en", "CODEX_HOME=managed"}) {
		t.Fatal(got)
	}
}
