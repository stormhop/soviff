package api

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
)

func stageFourFixture(t *testing.T) (*Harness, model.Project) {
	t.Helper()
	root := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	t.Cleanup(func() {
		h.Close()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if running, err := pty.DaemonRunning(ctx, h.store.Dir); err == nil && running {
			_ = (&pty.Client{}).Call(ctx, h.store.Dir, "shutdown", pty.Request{}, nil)
		}
	})
	a := API{Harness: h, Store: h.store}
	r := Request{}
	r.Path = root
	result, err := a.workspaceRoute("project/add", r)
	if err != nil {
		t.Fatal(err)
	}
	return h, result.(model.Project)
}
func awaitSetup(t *testing.T, h *Harness, id, state string) model.Workspace {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		w, err := h.db.Workspace(id)
		if err != nil {
			t.Fatal(err)
		}
		if w.SetupState == state {
			return w
		}
		if w.SetupState == "failed" {
			t.Fatal(w.SetupError)
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("Timed out waiting for " + state)
	return model.Workspace{}
}

var terminalControl = regexp.MustCompile(`\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]`)

func readSetupLog(path string) ([]byte, error) {
	data, err := os.ReadFile(path)
	return terminalControl.ReplaceAll(data, nil), err
}

func TestWorkspaceSetupTrustAndRetry(t *testing.T) {
	h, p := stageFourFixture(t)
	write(t, p.Path, "soviff.yaml", "scripts: {setup: 'echo one; exit 1'}\n")
	run(t, p.Path, "add", "soviff.yaml")
	run(t, p.Path, "commit", "-m", "Setup fixture")
	r := Request{ProjectID: p.ID, Name: "Example"}
	value, err := h.creationRoute("workspace/create", r)
	if err != nil {
		t.Fatal(err)
	}
	w := value.(model.Workspace)
	w = awaitSetup(t, h, w.ID, "needs-trust")
	r.ID = w.ID
	r.Hash = w.SetupHash
	r.Always = true
	write(t, w.Path, "soviff.yaml", "scripts: {setup: 'echo two; exit 1'}\n")
	if _, err = h.creationRoute("project/hooks/trust", r); err != nil {
		t.Fatal(err)
	}
	w = awaitSetup(t, h, w.ID, "needs-trust")
	if w.SetupHash == r.Hash {
		t.Fatal("Trust did not follow content")
	}
	r.Hash = w.SetupHash
	if _, err = h.creationRoute("project/hooks/trust", r); err != nil {
		t.Fatal(err)
	}
	w = awaitSetup(t, h, w.ID, "failed")
	if !strings.Contains(w.SetupError, "exit status 1") {
		t.Fatal(w.SetupError)
	}
	b, err := readSetupLog(w.SetupLog)
	if err != nil || strings.TrimSpace(string(b)) != "two" {
		t.Fatal(string(b), err)
	}
	write(t, w.Path, "soviff.yaml", "scripts: {setup: 'echo done'}\n")
	if _, err = h.creationRoute("workspace/setup/retry", r); err != nil {
		t.Fatal(err)
	}
	w = awaitSetup(t, h, w.ID, "needs-trust")
	r.Hash = w.SetupHash
	if _, err = h.creationRoute("project/hooks/trust", r); err != nil {
		t.Fatal(err)
	}
	awaitSetup(t, h, w.ID, "ready")
	if _, err = os.Stat(filepath.Join(w.Path, ".git")); err != nil {
		t.Fatal(err)
	}
	p, err = h.db.Project(p.ID)
	if err != nil || p.TrustedSetupHash != w.SetupHash {
		t.Fatal(err, p.TrustedSetupHash)
	}
}
func TestWorkspaceCancelCreation(t *testing.T) {
	h, p := stageFourFixture(t)
	r := Request{ProjectID: p.ID, Name: "Cancel me"}
	value, err := h.creationRoute("workspace/create", r)
	if err != nil {
		t.Fatal(err)
	}
	w := value.(model.Workspace)
	r.ID = w.ID
	if _, err = h.creationRoute("workspace/create/cancel", r); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if _, err = h.db.Workspace(w.ID); err != nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err = h.db.Workspace(w.ID); err == nil {
		t.Fatal("Workspace survived cancellation")
	}
	if _, err = os.Stat(w.Path); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	if _, err = git(p.Path, "show-ref", "--verify", "refs/heads/"+w.Branch); err == nil {
		t.Fatal("Branch survived cancellation")
	}
}

func TestWorkspaceWaitForSuccessfulSetup(t *testing.T) {
	h, p := stageFourFixture(t)
	write(t, p.Path, "soviff.yaml", "setupAgentStartupPolicy: wait-for-setup\nscripts: {setup: 'exit 1'}\ndefaultTabs: [{title: Agent, command: never}, {title: Logs, command: tail}]\n")
	run(t, p.Path, "add", ".")
	run(t, p.Path, "commit", "-m", "Setup fixture")
	r := Request{ProjectID: p.ID, Name: "Wait"}
	r.Agent.Provider = "fake"
	value, err := h.creationRoute("workspace/create", r)
	if err != nil {
		t.Fatal(err)
	}
	w := awaitSetup(t, h, value.(model.Workspace).ID, "needs-trust")
	r.ID = w.ID
	r.Hash = w.SetupHash
	if _, err = h.creationRoute("project/hooks/trust", r); err != nil {
		t.Fatal(err)
	}
	w = awaitSetup(t, h, w.ID, "failed")
	if w.StartupThreadID != "" || len(w.DefaultTabs) != 2 || w.DefaultTabs[0].Command != "" || w.DefaultTabs[1].Command != "tail" {
		t.Fatal(w)
	}
	write(t, w.Path, "soviff.yaml", "setupAgentStartupPolicy: wait-for-setup\nscripts: {setup: 'echo ready'}\n")
	if _, err = h.creationRoute("workspace/setup/retry", r); err != nil {
		t.Fatal(err)
	}
	w = awaitSetup(t, h, w.ID, "needs-trust")
	r.Hash = w.SetupHash
	if _, err = h.creationRoute("project/hooks/trust", r); err != nil {
		t.Fatal(err)
	}
	if w = awaitSetup(t, h, w.ID, "ready"); w.StartupThreadID == "" {
		t.Fatal("Missing chat")
	}
}

func TestWorkspaceRefreshBase(t *testing.T) {
	for _, dirty := range []bool{false, true} {
		h, p := stageFourFixture(t)
		remote := repo(t)
		run(t, p.Path, "remote", "add", "origin", remote)
		run(t, p.Path, "fetch", "origin")
		run(t, remote, "fetch", p.Path, "main")
		run(t, remote, "switch", "-C", "main", "FETCH_HEAD")
		before := run(t, p.Path, "rev-parse", "HEAD")
		write(t, remote, "remote-file", "new")
		run(t, remote, "add", ".")
		run(t, remote, "commit", "-m", "Update remote")
		want := run(t, remote, "rev-parse", "HEAD")
		if dirty {
			write(t, p.Path, "local-only", "keep")
		}
		r := Request{ProjectID: p.ID, Name: "No sync"}
		initial, err := h.creationRoute("workspace/create", r)
		if err != nil {
			t.Fatal(err)
		}
		if w := awaitSetup(t, h, initial.(model.Workspace).ID, "ready"); w.Head != before || run(t, p.Path, "rev-parse", "origin/main") == want {
			t.Fatal("Unconfigured refresh fetched the remote branch")
		}
		if _, err := h.db.UpdateProject(p.ID, func(p *model.Project) error {
			p.KeepLocalMainUpToDate = new(true)
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		r.Name = "Sync"
		v, err := h.creationRoute("workspace/create", r)
		if err != nil {
			t.Fatal(err)
		}
		w := awaitSetup(t, h, v.(model.Workspace).ID, "ready")
		if w.Head != want {
			t.Fatal(w.Head, want)
		}
		expected := want
		if dirty {
			expected = before
		}
		if got := run(t, p.Path, "rev-parse", "HEAD"); got != expected {
			t.Fatal(got, expected)
		}
	}
}

func TestWorkspaceUsesConfigurationFromEachCheckout(t *testing.T) {
	h, p := stageFourFixture(t)
	write(t, p.Path, ".gitignore", "cache/\n")
	write(t, p.Path, "cache/db", "shared")
	write(t, p.Path, "soviff.yaml", "scripts: {setup: 'echo primary'}\nworktree: {sharedDirectories: [cache]}\n")
	run(t, p.Path, "add", ".")
	run(t, p.Path, "commit", "-m", "Primary setup")
	run(t, p.Path, "switch", "-c", "feature")
	write(t, p.Path, "soviff.yaml", "scripts: {setup: 'echo feature'}\n")
	run(t, p.Path, "add", ".")
	run(t, p.Path, "commit", "-m", "Feature setup")
	run(t, p.Path, "switch", "main")
	r := Request{ProjectID: p.ID, Name: "Separate configuration", BaseRef: "feature"}
	v, err := h.creationRoute("workspace/create", r)
	if err != nil {
		t.Fatal(err)
	}
	w := awaitSetup(t, h, v.(model.Workspace).ID, "needs-trust")
	if _, err = os.Readlink(filepath.Join(w.Path, "cache")); err != nil {
		t.Fatal(err)
	}
	r.ID = w.ID
	r.Hash = w.SetupHash
	if _, err = h.creationRoute("project/hooks/trust", r); err != nil {
		t.Fatal(err)
	}
	awaitSetup(t, h, w.ID, "ready")
	b, err := readSetupLog(w.SetupLog)
	if err != nil || strings.TrimSpace(string(b)) != "feature" {
		t.Fatal(string(b), err)
	}
}

func TestWorkspaceSkipInvalidSetup(t *testing.T) {
	h, p := stageFourFixture(t)
	write(t, p.Path, "soviff.yaml", "scripts: [")
	run(t, p.Path, "add", ".")
	run(t, p.Path, "commit", "-m", "Invalid setup")
	value, err := h.creationRoute("workspace/create", Request{ProjectID: p.ID, Name: "Skip", RunSetup: "skip"})
	if err != nil {
		t.Fatal(err)
	}
	w := awaitSetup(t, h, value.(model.Workspace).ID, "ready")
	if len(w.SetupWarnings) == 0 || !strings.Contains(w.SetupWarnings[0], "soviff.yaml") {
		t.Fatal(w.SetupWarnings)
	}
}
