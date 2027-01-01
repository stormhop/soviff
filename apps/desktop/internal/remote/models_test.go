package remote

import (
	"context"
	"crypto/rand"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
)

type modelAgents struct{ testAgents }

func (a *modelAgents) RemoteModels(_ context.Context, project, agent string) (Catalog, error) {
	if project != "project" || agent != "agent" {
		return Catalog{}, errDenied
	}
	return Catalog{Modes: []string{"ask", "auto", "full-access"}, Models: []ModelChoice{{ID: "one", Name: "One", Efforts: []string{"low"}}}}, nil
}

func TestModelCatalogAndModeGrant(t *testing.T) {
	agents := &modelAgents{}
	s := &session{ctx: t.Context(), device: device{Permission: "both", Project: "project"}, streamID: rand.Text(), agents: agents}
	request := httptest.NewRequest("GET", "/v1/models?agent=agent", nil)
	catalog, status := s.models(request)
	if status != 200 || !slices.Equal(catalog.Modes, []string{"ask"}) || len(catalog.Models) != 1 {
		t.Fatal(catalog, status)
	}
	cmd := Command{ID: rand.Text(), Session: s.streamID, Action: "create", Workspace: "ws", Provider: "agent", Text: "Hello", NextMode: "full-access"}
	if r := s.execute(cmd); r.State != "denied" || agents.calls.Load() != 0 {
		t.Fatal("mode changed without a grant", r)
	}
	s.Modes = true
	if catalog, _ = s.models(request); len(catalog.Modes) != 3 {
		t.Fatal(catalog)
	}
	if r := s.execute(cmd); r.State != "sent" {
		t.Fatal(r)
	}
	for _, change := range []func(*Command){
		func(c *Command) { c.Action, c.Thread, c.Turn = "steer", "thread", "turn" },
		func(c *Command) { c.Action, c.Thread, c.Turn, c.Text = "stop", "thread", "turn", "" },
		func(c *Command) { c.Text = "/full-access" },
	} {
		c := cmd
		c.ID = rand.Text()
		change(&c)
		if r := s.execute(c); r.State != "invalid" {
			t.Fatal(c.Action, r)
		}
	}
	s.Permission = "read"
	if _, status := s.models(request); status != http.StatusForbidden {
		t.Fatal(status)
	}
	if !catalog.Allows("one", "low") || catalog.Allows("one", "high") || catalog.Allows("--flag", "") || catalog.Allows("", "low") {
		t.Fatal("model validation")
	}
}
