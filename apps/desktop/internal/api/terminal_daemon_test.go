package api

import (
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	if len(os.Args) == 3 && os.Args[1] == "--ptyd" {
		if err := pty.Serve(os.Args[2]); err != nil {
			os.Exit(1)
		}
		return
	}
	tracker.DefaultSecretStore = &memorySecretStore{}
	os.Exit(testcli.GitConfig(m))
}

func TestSetupPTYSurvivesHarnessRestart(t *testing.T) {
	h, p := stageFourFixture(t)
	write(t, p.Path, "soviff.yaml", "scripts: {setup: 'echo started >> executions; until test -f resume; do sleep 0.1; done; echo completed'}\n")
	run(t, p.Path, "add", "soviff.yaml")
	run(t, p.Path, "commit", "-m", "Setup fixture")
	v, err := h.creationRoute("workspace/create", Request{ProjectID: p.ID, Name: "Resume setup"})
	if err != nil {
		t.Fatal(err)
	}
	w := awaitSetup(t, h, v.(model.Workspace).ID, "needs-trust")
	req := Request{ID: w.ID}
	req.Hash = w.SetupHash
	if _, err = h.creationRoute("project/hooks/trust", req); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(w.Path, "executions")
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err = os.Stat(path); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal(err)
		}
		time.Sleep(10 * time.Millisecond)
	}
	h.Close()
	next := NewHarness(h.store)
	defer next.Close()
	write(t, w.Path, "resume", "ok")
	awaitSetup(t, next, w.ID, "ready")
	b, err := os.ReadFile(path)
	if err != nil || string(b) != "started\n" {
		t.Fatal(string(b), err)
	}
}
