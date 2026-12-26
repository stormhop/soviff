package api

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func mergeRequestWorktree(project, branch string) Request {
	r := Request{ProjectID: project, BranchName: branch, RunSetup: "skip"}
	r.Source.Kind = gitLabWorktree
	r.Source.Value = "https://127.0.0.1/team/app/-/merge_requests/8"
	return r
}

func TestGitLabWorktreeReusesExactLocalBranch(t *testing.T) {
	h, p := stageFourFixture(t)
	run(t, p.Path, "remote", "add", "origin", "git@127.0.0.1:team/app.git")
	branch := "feature/FIX-1"
	run(t, p.Path, "branch", branch)
	expected := run(t, p.Path, "rev-parse", "HEAD")
	write(t, p.Path, "more.txt", "after branch")
	run(t, p.Path, "add", "more.txt")
	run(t, p.Path, "commit", "-m", "Advance main")
	r := mergeRequestWorktree(p.ID, branch)
	r.ExpectedSHA = expected
	preview, err := h.newWorkspace(p, r, true)
	if err != nil || !preview.PreserveBranchOnDelete || preview.Branch != branch || preview.BaseRef != branch {
		t.Fatal(preview, err)
	}
	if err = os.MkdirAll(preview.Path, 0755); err != nil {
		t.Fatal(err)
	}
	w, err := h.newWorkspace(p, r, false)
	if err != nil {
		t.Fatal(err)
	}
	w = awaitSetup(t, h, w.ID, "ready")
	if !w.PreserveBranchOnDelete || w.Path == preview.Path || w.Branch != branch || run(t, w.Path, "rev-parse", "HEAD") != expected || len(w.LinkedItems) != 1 || w.LinkedItems[0].URL != r.Source.Value {
		t.Fatal(w)
	}
	open, err := h.creationRoute("workspace/create/preview", r)
	if err != nil || open.(map[string]any)["workspaceId"] != w.ID {
		t.Fatal(open, err)
	}
	if _, err = h.newWorkspace(p, r, false); err == nil || !strings.Contains(err.Error(), "already checked out") {
		t.Fatal("duplicate branch", err)
	}
}

func TestGitLabWorktreeUsesKnownRemoteRevisionAndRejectsOtherProjects(t *testing.T) {
	h, p := stageFourFixture(t)
	run(t, p.Path, "remote", "add", "origin", "https://127.0.0.1/team/app.git")
	r := mergeRequestWorktree(p.ID, "new/code")
	if _, err := h.newWorkspace(p, r, true); err == nil {
		t.Fatal("missing source silently used main")
	}
	r.ExpectedSHA = strings.Repeat("a", 40)
	for _, link := range []string{"https://127.0.0.1/team/different/-/merge_requests/8", "https://elsewhere.test/team/app/-/merge_requests/8", "https://127.0.0.1/team/app/-/issues/8", "https://127.0.0.1/team/app/-/merge_requests/0"} {
		bad := r
		bad.Source.Value = link
		if _, err := h.newWorkspace(p, bad, true); err == nil {
			t.Fatal(link)
		}
	}
	r.ExpectedSHA = "HEAD"
	if _, err := h.newWorkspace(p, r, true); err == nil {
		t.Fatal("unvalidated revision")
	}
	r.ExpectedSHA = ""
	hash := run(t, p.Path, "rev-parse", "HEAD")
	run(t, p.Path, "update-ref", "refs/remotes/origin/"+r.BranchName, hash)
	write(t, p.Path, "another.txt", "changed")
	run(t, p.Path, "add", "another.txt")
	run(t, p.Path, "commit", "-m", "Advance main")
	r.BaseRef = "main"
	w, err := h.newWorkspace(p, r, false)
	if err != nil {
		t.Fatal(err)
	}
	w = awaitSetup(t, h, w.ID, "ready")
	if w.PreserveBranchOnDelete || w.Branch != r.BranchName || w.Head != hash || run(t, w.Path, "rev-parse", "HEAD") != hash {
		t.Fatal(w)
	}
}

func TestGitLabWorktreeFetchesOnlyOnCreate(t *testing.T) {
	h, p := stageFourFixture(t)
	remote := repo(t)
	write(t, remote, "mr.txt", "review revision")
	run(t, remote, "add", "mr.txt")
	run(t, remote, "commit", "-m", "Only on the merge request")
	run(t, remote, "update-ref", "refs/merge-requests/8/head", "HEAD")
	dir := t.TempDir()
	ssh := filepath.Join(dir, "ssh")
	testcli.Script(t, ssh, `#!/bin/sh
printf 'fetch\n' >> "$SOVIFF_TEST_CALLS"
exec git-upload-pack "$SOVIFF_TEST_REMOTE"
`)
	t.Setenv("SOVIFF_TEST_REMOTE", remote)
	calls := filepath.Join(dir, "calls")
	t.Setenv("SOVIFF_TEST_CALLS", calls)
	t.Setenv("GIT_SSH_VARIANT", "ssh")
	t.Setenv("GIT_SSH_COMMAND", "'"+filepath.ToSlash(ssh)+"'")
	t.Setenv("GIT_ALLOW_PROTOCOL", "ssh")
	run(t, p.Path, "remote", "add", "origin", "git@127.0.0.1:team/app.git")
	r := mergeRequestWorktree(p.ID, "feature/checkout")
	r.ExpectedSHA = run(t, remote, "rev-parse", "HEAD")
	view, err := h.creationRoute("workspace/create/preview", r)
	if err != nil || view.(map[string]any)["needsFetch"] != true {
		t.Fatal(view, err)
	}
	if _, err = os.Stat(calls); !os.IsNotExist(err) {
		t.Fatal("network during preview")
	}
	result, err := h.creationRoute("workspace/create", r)
	if err != nil {
		t.Fatal(err)
	}
	w := awaitSetup(t, h, result.(model.Workspace).ID, "ready")
	if run(t, w.Path, "rev-parse", "HEAD") != r.ExpectedSHA || run(t, w.Path, "branch", "--show-current") != r.BranchName {
		t.Fatal(w)
	}
	if data, err := os.ReadFile(calls); err != nil || string(data) != "fetch\n" {
		t.Fatal(string(data), err)
	}
	r.BranchName = "other-ref"
	r.ExpectedSHA = strings.Repeat("b", 40)
	result, err = h.creationRoute("workspace/create", r)
	if err != nil {
		t.Fatal(err)
	}
	failed := awaitSetup(t, h, result.(model.Workspace).ID, "failed")
	if !strings.Contains(failed.SetupError, "changed") {
		t.Fatal(failed.SetupError)
	}
	if _, err = git(p.Path, "show-ref", "--verify", "--quiet", "refs/heads/other-ref"); err == nil {
		t.Fatal("created unrelated branch on mismatch")
	}
}
