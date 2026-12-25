package api

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func auditCheckpoint(t *testing.T, dir, phase string) Checkpoint {
	t.Helper()
	cp, err := CreateCheckpoint(dir, "thread", "turn", phase)
	if err != nil {
		t.Fatal(err)
	}
	return cp
}

func TestAuditCheckpointRegression(t *testing.T) {
	for _, action := range []string{"edit", "add", "delete", "rename", "stage", "stage-only", "commit", "switch"} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()
			dir := repo(t)
			run(t, dir, "branch", "feature")
			write(t, dir, "branch.txt", "other branch\n")
			run(t, dir, "add", "branch.txt")
			run(t, dir, "commit", "-m", "Diverge")
			run(t, dir, "switch", "feature")
			if action == "stage-only" {
				write(t, dir, "hello.go", "user edit\n")
			}
			initial := run(t, dir, "status", "--porcelain")
			before := auditCheckpoint(t, dir, "before")
			switch action {
			case "add":
				write(t, dir, "new.txt", "new\n")
			case "delete":
				run(t, dir, "rm", "hello.go")
			case "rename":
				run(t, dir, "mv", "hello.go", "renamed.go")
			case "stage-only":
				run(t, dir, "add", "hello.go")
			default:
				if action == "switch" {
					run(t, dir, "switch", "main")
				}
				write(t, dir, "hello.go", "agent edit\n")
				if action == "stage" || action == "commit" {
					run(t, dir, "add", "hello.go")
				}
				if action == "commit" {
					run(t, dir, "commit", "-m", "Agent change")
				}
			}
			after := auditCheckpoint(t, dir, "after")
			status, err := Status(Query{Repo: dir, Mode: "turn", Base: before.Commit, Head: after.Commit})
			if err != nil {
				t.Fatal(err)
			}
			paths, err := changedPaths(dir, before.Commit, after.Commit)
			if err != nil {
				t.Fatal(err)
			}
			if action == "stage-only" || action == "switch" {
				paths = []string{"hello.go"}
			}
			var shown []string
			for _, file := range status.Files {
				shown = append(shown, file.Path)
				if file.PreviousPath != "" {
					shown = append(shown, file.PreviousPath)
				}
			}
			slices.Sort(shown)
			slices.Sort(paths)
			if !slices.Equal(paths, shown) {
				t.Errorf("paths shown %v, checkpoint paths %v", shown, paths)
			}
			err = restoreTestCheckpoint(dir, before, after)
			if action == "switch" || action == "commit" {
				if err == nil {
					t.Error("accepted a moved HEAD")
				}
				data, readErr := os.ReadFile(filepath.Join(dir, "hello.go"))
				if readErr != nil || string(data) != "agent edit\n" {
					t.Errorf("changed files on refusal: %q, %v", data, readErr)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if got := run(t, dir, "status", "--porcelain"); got != initial {
				t.Fatalf("got %q, want %q", got, initial)
			}
		})
	}
}

func TestAuditRollbackRestoresSafetySnapshot(t *testing.T) {
	dir := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	enableTestCheckpoints(t, h)
	adapter := &checkpointTestAdapter{}
	h.adapters["fake"] = adapter
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: testcli.Placeholder()}}}); err != nil {
		t.Fatal(err)
	}
	start, err := h.SendThread(ThreadSendRequest{Repo: dir, Provider: "fake", Prompt: "edit"})
	if err != nil {
		t.Fatal(err)
	}
	snap := waitThread(t, h, start.Thread.ID)
	id := snap.Turns[0].ID
	before := run(t, dir, "status", "--porcelain")
	data, err := os.ReadFile(filepath.Join(dir, "agent-created.bin"))
	if err != nil {
		t.Fatal(err)
	}
	h.restoreTurnFiles = func(repo, ref string, paths []string) error {
		write(t, repo, paths[0], "failed restore")
		run(t, repo, "add", paths[0])
		return errors.New("injected restore failure")
	}
	if _, err := h.UndoTurn(start.Thread.ID, id, id); err == nil || !strings.Contains(err.Error(), "injected") {
		t.Fatalf("undo: %v", err)
	}
	actual, err := os.ReadFile(filepath.Join(dir, "agent-created.bin"))
	if err != nil || !bytes.Equal(data, actual) || run(t, dir, "status", "--porcelain") != before {
		t.Fatal("failed to restore safety snapshot")
	}
	if len(adapter.session.rollbacks) != 1 || run(t, dir, "for-each-ref", "refs/soviff/pre-rewind") != "" {
		t.Fatal("unexpected rewind state")
	}
	h.restoreTurnFiles = restoreCheckpointPaths
	if _, err := h.UndoTurn(start.Thread.ID, id, id); err != nil {
		t.Fatal(err)
	}
	if len(adapter.session.rollbacks) != 1 {
		t.Fatal("retry rewound provider twice")
	}
}

func TestAuditCheckpointExpiryPreservesTurnStats(t *testing.T) {
	dir := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	enableTestCheckpoints(t, h)
	h.adapters["fake"] = &checkpointTestAdapter{}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: testcli.Placeholder()}}}); err != nil {
		t.Fatal(err)
	}
	start, err := h.SendThread(ThreadSendRequest{Repo: dir, Provider: "fake", Prompt: "edit"})
	if err != nil {
		t.Fatal(err)
	}
	before := waitThread(t, h, start.Thread.ID)
	if _, err := h.db.PruneCheckpoints(time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	after, err := h.db.GetThread(start.Thread.ID)
	if err != nil {
		t.Fatal(err)
	}
	if after.Thread.Added != before.Thread.Added || after.Thread.Deleted != before.Thread.Deleted || len(after.Checkpoints) != 2 {
		t.Fatal("checkpoint expiry lost turn totals")
	}
	for _, c := range after.Checkpoints {
		if c.Ref != "" || c.Commit != "" || (c.Phase == "after" && len(c.Files) == 0) {
			t.Fatalf("expired checkpoint %+v", c)
		}
	}
}
