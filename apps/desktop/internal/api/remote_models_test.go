package api

import (
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/remote"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func TestRemoteCatalogDefaultsAreAccepted(t *testing.T) {
	check := ProviderCheck{
		Models:        []string{"listed", "options", "plain"},
		EffortByModel: map[string][]string{"listed": {"low", "high"}},
		ModelOptions: map[string]modelOptions{
			"listed":  {DefaultReasoningEffort: "medium"},
			"options": {DefaultReasoningEffort: "medium", SupportedReasoningEfforts: []reasoningOption{{Effort: "medium"}, {Effort: "high"}}},
			"plain":   {DefaultReasoningEffort: "medium"},
		},
	}
	catalog := remoteCatalog(Provider{ID: "agent", Kind: "codex"}, check)
	for _, choice := range catalog.Models {
		if !catalog.Allows(choice.ID, choice.Effort) {
			t.Fatal("offered a choice that would be rejected", choice)
		}
	}
	if options := catalog.Models[1]; options.Effort != "medium" || len(options.Efforts) != 2 {
		t.Fatal(options)
	}
}

func TestRemoteCreateWithModel(t *testing.T) {
	f := newTaskFixture(t)
	h := f.h
	done := make(chan struct{})
	close(done)
	h.remoteCatalogs.entries = map[string]*remoteCatalogEntry{"fake": {done: done, catalog: remote.Catalog{Models: []remote.ModelChoice{{ID: "small", Efforts: []string{"low"}}, {ID: "large"}}}}}
	cmd := remote.Command{Action: "create", Workspace: store.ScratchScope, Provider: "fake", Model: "small", Effort: "low", NextMode: "auto"}
	for _, change := range []func(*remote.Command){
		func(c *remote.Command) { c.Model = "unknown" },
		func(c *remote.Command) { c.Effort = "extreme" },
		func(c *remote.Command) { c.NextMode = "unknown" },
	} {
		c := cmd
		change(&c)
		if r := h.ExecuteRemote(t.Context(), store.ApplicationScope, c); r.State != "invalid" && r.State != "model" {
			t.Fatal(c, r)
		}
	}
	r := h.ExecuteRemote(t.Context(), store.ApplicationScope, cmd)
	if r.State != "created" || r.Unsent {
		t.Fatal(r)
	}
	snap, err := h.db.GetThreadState(r.Thread)
	if err != nil || snap.Thread.Model != "small" || snap.Thread.Settings.Effort != "low" || snap.Thread.Settings.Mode != "auto" {
		t.Fatal(snap.Thread, err)
	}
	cmd.Text = "Hello from the phone"
	r = h.ExecuteRemote(t.Context(), store.ApplicationScope, cmd)
	if r.State != "created" || r.Unsent {
		t.Fatal(r)
	}
	snap, err = h.db.GetThreadState(r.Thread)
	if err != nil || len(snap.Turns) != 1 || snap.Thread.Model != "small" {
		t.Fatal(len(snap.Turns), snap.Thread, err)
	}
	sync, err := h.db.SyncProjectChat(t.Context(), store.ApplicationScope, r.Thread, 0)
	if err != nil || sync.Snapshot.Model != "small" || sync.Snapshot.Effort != "low" {
		t.Fatal(sync.Snapshot, err)
	}
}
