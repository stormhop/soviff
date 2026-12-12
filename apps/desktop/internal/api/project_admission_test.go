package api

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
)

func TestImportDepthAndAtomicGroup(t *testing.T) {
	h, p := stageFourFixture(t)
	a := API{Harness: h, Store: h.store}
	parent := t.TempDir()
	for _, rel := range []string{"one", "two/repo", "three/deep/repo", "four/a/b/repo"} {
		dir := filepath.Join(parent, rel)
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
		run(t, dir, "init", "-q")
	}
	ctx := t.Context()
	repos, err := scanRepositories(ctx, parent)
	var paths []string
	for _, repo := range repos {
		paths = append(paths, repo.Path)
	}
	if err != nil || len(paths) != 3 {
		t.Fatal(paths, err)
	}
	stopped, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := scanRepositories(stopped, parent); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if _, err := a.admission(ctx, "project/import", Request{Name: "Group", Repos: append(append([]string{}, paths...), p.Path)}); err == nil {
		t.Fatal("Expected duplicate to roll back group")
	}
	before, err := h.db.Projects()
	if err != nil || len(before) != 1 {
		t.Fatal(before, err)
	}
	if _, err := a.admission(ctx, "project/import", Request{Name: "Group", Repos: paths}); err != nil {
		t.Fatal(err)
	}
	after, err := h.db.Projects()
	if err != nil || len(after) != 4 {
		t.Fatal(after, err)
	}
	for _, item := range after[1:] {
		if item.ProjectGroupID == "" || item.ProjectGroupID != after[1].ProjectGroupID || item.ProjectGroupName != "Group" || item.AgentTrust != "trusted" {
			t.Fatal(item)
		}
	}
}

func TestProjectAdmissionTrust(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := API{Harness: h, Store: h.store}
	root := repo(t)
	req := Request{}
	req.Path = root
	result, err := a.workspaceRoute("project/add", req)
	if err != nil {
		t.Fatal(err)
	}
	p := result.(model.Project)
	if p.AgentTrust != "trusted" || h.checkChatTrust(Provider{Kind: "codex"}, p.Path, p.Path, true) != nil || h.checkChatTrust(Provider{Kind: "claude"}, p.Path, p.Path, true) != nil {
		t.Fatal("Project was not ready for agents after admission", p.AgentTrust)
	}
	if _, err := h.db.UpdateProject(p.ID, func(p *model.Project) error {
		p.AgentTrust = "denied"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := h.db.RemoveProject(p.ID); err != nil {
		t.Fatal(err)
	}
	value, err := a.admission(t.Context(), "project/import", Request{Repos: []string{p.Path}})
	if err != nil || value.([]model.Project)[0].AgentTrust != "denied" {
		t.Fatal(value, err)
	}
	if h.checkChatTrust(Provider{Kind: "codex"}, p.Path, p.Path, true) == nil {
		t.Fatal("Import changed a saved denial")
	}
	value, err = a.admission(t.Context(), "project/create", Request{Dir: t.TempDir(), Name: "local", Action: "folder"})
	if err != nil || value.(model.Project).AgentTrust != "trusted" {
		t.Fatal(value, err)
	}
}

func TestCloneTerminalFailure(t *testing.T) {
	h, _ := stageFourFixture(t)
	a := API{Harness: h, Store: h.store}
	ctx := t.Context()
	defer a.terminals.Call(context.Background(), a.Store.Dir, "shutdown", pty.Request{}, nil)
	dir := t.TempDir()
	value, err := a.admission(ctx, "project/clone", Request{Dir: dir, Name: "clone", Text: filepath.Join(dir, "missing")})
	if err != nil {
		t.Fatal(err)
	}
	id := value.(pty.Info).ID
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		var sessions []pty.Info
		if err := a.terminals.Call(ctx, a.Store.Dir, "list", pty.Request{}, &sessions); err != nil {
			t.Fatal(err)
		}
		for _, s := range sessions {
			if s.ID == id && s.Exited {
				if s.Code == 0 {
					t.Fatal("Expected clone failure")
				}
				return
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("Clone did not exit")
}
