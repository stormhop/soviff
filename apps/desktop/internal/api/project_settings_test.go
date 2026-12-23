package api

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestProjectSettingsValidation(t *testing.T) {
	h, p := stageFourFixture(t)
	a := API{Harness: h}
	write(t, p.Path, ".gitignore", ".env\ncache/\n")
	write(t, p.Path, ".env", "file")
	write(t, p.Path, "cache/a", "file")
	write(t, p.Path, "untracked", "file")
	home := t.TempDir()
	testcli.SetHome(t, home)
	patch := func(value string) error {
		_, err := a.workspaceRoute("project/update", Request{ID: p.ID, Patch: json.RawMessage(value)})
		return err
	}
	for _, value := range []string{
		`{"displayName":"  "}`,
		`{"badgeColor":"wrong"}`,
		`{"icon":{"type":"image","src":"data:image/png;base64,YnJva2Vu"}}`,
		`{"branchPrefix":"has spaces/"}`,
		`{"worktreeBaseRef":"missing-branch"}`,
		`{"worktreeBasePath":"relative"}`,
		`{"sharedPaths":[".env","untracked"]}`,
		`{"sharedPaths":["../outside"]}`,
		`{"sparsePresets":{" ":["src"]}}`,
		`{"sparsePresets":{"empty":[]}}`,
		`{"sparsePresets":{"bad":[".git"]}}`,
	} {
		if err := patch(value); err == nil {
			t.Errorf("accepted %s", value)
		}
	}
	if err := patch(`{"displayName":"Test","badgeColor":"#123abc","branchPrefix":"team/","worktreeBaseRef":"main","worktreeBasePath":"~/trees","sharedPaths":[".env","cache"],"sparsePresets":{"src":["src"],"docs":["docs"]}}`); err != nil {
		t.Fatal(err)
	}
	if err := patch(`{"sparsePresets":{"renamed":["src"]}}`); err != nil {
		t.Fatal(err)
	}
	got, err := h.db.Project(p.ID)
	if err != nil || len(got.SparsePresets) != 1 || got.SparsePresets["renamed"][0] != "src" || got.WorktreeBasePath != filepath.Join(home, "trees") || got.BranchPrefix != "team/" {
		t.Fatal(err, got)
	}
	if err := patch(`{"sparsePresets":{}}`); err != nil {
		t.Fatal(err)
	}
	got, err = h.db.Project(p.ID)
	if err != nil || len(got.SparsePresets) != 0 {
		t.Fatal(err, got.SparsePresets)
	}
}

func TestProjectWorktreePreviewAndLegacyPreset(t *testing.T) {
	h, p := stageFourFixture(t)
	run(t, p.Path, "update-ref", "refs/remotes/origin/main", "HEAD")
	run(t, p.Path, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")
	run(t, p.Path, "switch", "-c", "feature")
	write(t, p.Path, "feature.txt", "feature")
	run(t, p.Path, "add", ".")
	run(t, p.Path, "commit", "-m", "Feature")
	if _, err := h.db.UpdateProject(p.ID, func(p *model.Project) error {
		p.SparsePresets = map[string][]string{"": {"docs"}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	req := Request{ProjectID: p.ID, Name: "Preview"}
	for _, ref := range []string{"", "feature"} {
		req.BaseRef = ref
		want := ref
		if want == "" {
			want = "main"
		}
		preview, err := h.creationRoute("workspace/create/preview", req)
		if err != nil || preview.(map[string]any)["baseRef"] != want {
			t.Fatal(preview, err)
		}
		value, err := h.creationRoute("workspace/create", req)
		if err != nil {
			t.Fatal(err)
		}
		w := awaitSetup(t, h, value.(model.Workspace).ID, "ready")
		if len(w.SparseDirectories) != 0 || w.Head != run(t, p.Path, "rev-parse", want) {
			t.Fatal(w)
		}
	}
	req.BaseRef = "missing"
	for _, route := range []string{"workspace/create/preview", "workspace/create"} {
		if _, err := h.creationRoute(route, req); err == nil {
			t.Fatal("invalid base accepted", route)
		}
	}
}

func TestFolderInstructionSettings(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := API{Harness: h}
	dir := t.TempDir()
	add := Request{}
	add.Path = dir
	item, err := a.workspaceRoute("project/add", add)
	if err != nil {
		t.Fatal(err)
	}
	p := item.(model.Project)
	req := Request{ProjectID: p.ID, Text: "instructions"}
	req.Path = "AGENTS.md"
	if _, err := a.projectInstructions("project/instructions/save", req); err != nil {
		t.Fatal(err)
	}
	data, err := a.projectInstructions("project/instructions", req)
	if err != nil || data.([]ProjectInstruction)[0].Content != req.Text {
		t.Fatal(data, err)
	}
	if _, err := os.Stat(filepath.Join(dir, ".git")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	req.Path = "../outside"
	if _, err := a.projectInstructions("project/instructions/save", req); err == nil || !strings.Contains(err.Error(), "AGENTS.md") {
		t.Fatal(err)
	}
}

func TestProjectBranchesStartWithNewestCommits(t *testing.T) {
	h, p := stageFourFixture(t)
	for _, branch := range []struct{ name, date string }{
		{"1.0/release", "2001-01-01T00:00:00Z"},
		{"3.0/release", "2003-01-01T00:00:00Z"},
		{"2.0/release", "2002-01-01T00:00:00Z"},
	} {
		t.Setenv("GIT_COMMITTER_DATE", branch.date)
		run(t, p.Path, "switch", "-c", branch.name)
		run(t, p.Path, "commit", "--allow-empty", "-m", branch.name)
	}
	result, err := h.creationRoute("project/branches", Request{ProjectID: p.ID, Search: "release"})
	if err != nil || !slices.Equal(result.([]string), []string{"3.0/release", "2.0/release", "1.0/release"}) {
		t.Fatal(result, err)
	}
}
