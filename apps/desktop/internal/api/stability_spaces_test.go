package api

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

type undeletableStore struct{ *memorySecretStore }

func (s undeletableStore) Delete(context.Context, string, string) error {
	return errors.New("temporary store error")
}

func TestJiraDisconnectCanBeRetried(t *testing.T) {
	mem := useSecrets(t, nil)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	ctx := t.Context()
	if err := tracker.SaveJiraStore(ctx, tracker.JiraStore{Sites: []tracker.JiraAccount{{ID: "test", SiteURL: "https://issues.example.test", AuthType: "server", Token: "sample"}}}); err != nil {
		t.Fatal(err)
	}
	saveSpaces(t, a, model.Space{ID: "first", Name: "First", Accounts: map[string]string{"Jira": "test"}})
	tracker.DefaultSecretStore = undeletableStore{mem}
	req := Request{SpaceID: "first", Provider: "Jira"}
	_, err := a.integrationsRoute(ctx, "integrations/disconnect", req)
	if err == nil {
		t.Fatal("expected a transient storage error")
	}
	tracker.DefaultSecretStore = mem
	if _, err = a.integrationsRoute(ctx, "integrations/disconnect", req); err != nil {
		t.Fatal(err)
	}
	settings, err := a.GetSettings()
	if err != nil || settings.Spaces[0].Accounts["Jira"] != "" {
		t.Fatal(settings.Spaces, err)
	}
	if tracker.HasJiraStore(ctx) {
		t.Error("account remained saved after disconnect and retry")
	}
}

func TestOverlappingSpaceChangesConflict(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	settings, err := a.GetSettings()
	if err != nil {
		t.Fatal(err)
	}
	base := settings.Spaces
	save := func(change func(*model.Space)) error {
		next := base[0]
		change(&next)
		raw, err := json.Marshal(map[string]any{"spaces": []model.Space{next}})
		if err != nil {
			t.Fatal(err)
		}
		_, err = a.SetSpaces(raw, base)
		return err
	}
	if err = save(func(s *model.Space) { s.PermissionMode = "ask" }); err != nil {
		t.Fatal(err)
	}
	if err = save(func(s *model.Space) { s.Notifications = "off" }); errorCode(err) != "spaces_changed" {
		t.Fatal(err)
	}
	if settings, err = a.GetSettings(); err != nil || settings.Spaces[0].PermissionMode != "ask" {
		t.Fatal(settings.Spaces, err)
	}
}
