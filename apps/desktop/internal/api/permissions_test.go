package api

import (
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
	dbstore "github.com/stormhop/hunklo/apps/desktop/internal/store"
)

func TestAutoDeniedPermissionPublishesMatchedRule(t *testing.T) {
	store, err := dbstore.Open(filepath.Join(t.TempDir(), "hunklo.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	h := &Harness{db: store, pool: provider.NewPool(time.Minute)}
	thread := model.Thread{ID: "thread", Repo: t.TempDir(), Provider: "codex", Status: model.ThreadIdle}
	if _, _, err := store.CreateThread(thread); err != nil {
		t.Fatal(err)
	}
	if _, _, err := store.StartTurn(model.Turn{ID: "turn", ThreadID: thread.ID}, model.Item{}, thread.Provider, "", model.TurnSettings{}); err != nil {
		t.Fatal(err)
	}
	settings := model.DefaultAppSettings()
	settings.Permissions.DisallowedTools = []string{"Bash"}
	raw, err := json.Marshal(settings)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SetSetting(appSettingsKey, string(raw)); err != nil {
		t.Fatal(err)
	}
	sub, unsubscribe := store.Hub().Subscribe(16)
	defer unsubscribe()
	(&threadSink{h: h, threadID: thread.ID}).ApprovalRequested(model.Approval{
		ID:       "approval",
		ThreadID: thread.ID,
		TurnID:   "turn",
		Tool:     "Bash",
		Command:  "rm -rf build",
		Kind:     "command",
		Summary:  "Run command",
		Status:   "pending",
	})
	var requested *model.Approval
	deadline := time.After(2 * time.Second)
	for requested == nil {
		select {
		case event := <-sub:
			if event.Type != model.EventApprovalRequested {
				continue
			}
			var approval model.Approval
			if err := json.Unmarshal(event.Data, &approval); err != nil {
				t.Fatal(err)
			}
			requested = &approval
		case <-deadline:
			t.Fatal("approval event was not published")
		}
	}
	if requested.AutoDecision != "deny" || requested.Rule == nil || requested.Rule.Source != "disallowedTools" {
		t.Fatalf("auto-deny event did not include its matched rule: %+v", requested)
	}
	var resolved *model.Approval
	deadline = time.After(2 * time.Second)
	for resolved == nil {
		select {
		case event := <-sub:
			if event.Type != model.EventApprovalResolved {
				continue
			}
			var approval model.Approval
			if err := json.Unmarshal(event.Data, &approval); err != nil {
				t.Fatal(err)
			}
			resolved = &approval
		case <-deadline:
			t.Fatal("resolved approval event was not published")
		}
	}
	if resolved.AutoDecision != "deny" || resolved.Rule == nil || resolved.Rule.Source != "disallowedTools" {
		t.Fatalf("resolved event did not preserve the matched rule: %+v", resolved)
	}
	snapshot, err := store.GetThread(thread.ID)
	if err != nil || len(snapshot.Approvals) != 1 || snapshot.Approvals[0].Decision != "deny" || snapshot.Approvals[0].AutoDecision != "deny" || snapshot.Approvals[0].Rule == nil || snapshot.Approvals[0].Rule.Source != "disallowedTools" {
		t.Fatalf("approval was not automatically denied: %+v %v", snapshot.Approvals, err)
	}
}

func TestAlwaysApprovalPersistsOnlyExactPendingTarget(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread := model.Thread{ID: "thread", Repo: filepath.Join(t.TempDir(), "repo"), Provider: "codex", Status: model.ThreadIdle}
	if _, _, err := h.db.CreateThread(thread); err != nil {
		t.Fatal(err)
	}
	if _, err := h.db.RequestApproval(model.Approval{ID: "approval", ThreadID: thread.ID, Tool: "Bash", Command: "echo *", Kind: "command", Status: "pending"}); err != nil {
		t.Fatal(err)
	}
	resolved, err := h.RespondApproval("approval", "always")
	if err != nil {
		t.Fatal(err)
	}
	if resolved.Rule == nil || resolved.Rule.Source != "always" || resolved.Rule.Pattern != "echo *" {
		t.Fatalf("resolved Always approval omitted its exact rule: %+v", resolved)
	}
	settings := h.currentAppSettings()
	if got := settings.Permissions.Decision("codex", "Bash", "echo *", thread.Repo); got != "allow" {
		t.Fatalf("exact command did not match persisted rule: %q", got)
	}
	if got := settings.Permissions.Decision("codex", "Bash", "echo a", thread.Repo); got != "" {
		t.Fatalf("wildcard in a literal Always target was expanded: %q", got)
	}
	if _, err := h.RespondApproval("approval", "always"); err == nil {
		t.Fatal("resolved approval was accepted a second time")
	}
	secondThread := model.Thread{ID: "thread-two", Repo: thread.Repo, Provider: "codex", Status: model.ThreadIdle}
	if _, _, err := h.db.CreateThread(secondThread); err != nil {
		t.Fatal(err)
	}
	(&threadSink{h: h, threadID: secondThread.ID}).ApprovalRequested(model.Approval{ID: "approval-two", ThreadID: secondThread.ID, Tool: "Bash", Command: "echo *", Kind: "command", Status: "pending"})
	autoResolved, err := h.db.GetThread(secondThread.ID)
	if err != nil || len(autoResolved.Approvals) != 1 || autoResolved.Approvals[0].Decision != "allow" || autoResolved.Approvals[0].Rule == nil || autoResolved.Approvals[0].Rule.Source != "always" {
		t.Fatalf("exact rule did not auto-resolve the second thread approval: %+v %v", autoResolved.Approvals, err)
	}
	if _, err := h.db.RequestApproval(model.Approval{ID: "broad", ThreadID: thread.ID, Tool: "permissions", Kind: "permissions", Status: "pending"}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.RespondApproval("broad", "always"); err == nil {
		t.Fatal("Always accepted an approval without a specific target")
	}
	snapshot, err := h.db.GetThread(thread.ID)
	if err != nil || len(snapshot.Approvals) != 2 || snapshot.Approvals[1].Status != "pending" {
		t.Fatalf("broad Always request was changed: %+v %v", snapshot.Approvals, err)
	}
}

func TestApprovalNotificationForPendingRequest(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	thread, _, err := h.DB().CreateThread(model.Thread{ID: "notify", Repo: "/repo", Provider: "fixture"})
	if err != nil {
		t.Fatal(err)
	}
	var notified []string
	h.OnNotify = func(id, kind string) {
		if id == thread.ID {
			notified = append(notified, kind)
		}
	}
	(&threadSink{h: h, threadID: thread.ID}).ApprovalRequested(model.Approval{ID: "manual", Tool: "Write", Kind: "file_change", Paths: []string{"test.txt"}})
	if len(notified) != 1 || notified[0] != "approval" {
		t.Fatalf("manual request did not dispatch an approval notification: %v", notified)
	}
}
