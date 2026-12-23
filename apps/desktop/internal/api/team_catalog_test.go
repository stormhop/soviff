package api

import (
	"context"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestTeamCatalogCacheScopesAndRejectsPartialResults(t *testing.T) {
	dir := t.TempDir()
	h := NewHarness(&Store{Dir: dir})
	defer h.Close()
	p := Provider{ID: "codex", Kind: "codex", Binary: testcli.Placeholder(), Env: map[string]string{"CODEX_HOME": "/account/one"}}
	otherProfile := p
	otherProfile.Env = map[string]string{"CODEX_HOME": "/account/two"}
	h.accountSignInVersions.Store("codex:", "login-one")
	key := h.teamCatalogKey(p, "/workspace")
	if key == "" || key == h.teamCatalogKey(p, "/workspace-2") || key == h.teamCatalogKey(otherProfile, "/workspace") {
		t.Fatal("catalog key ignored its workspace or profile")
	}
	h.accountSignInVersions.Store("codex:", "login-two")
	if key == h.teamCatalogKey(p, "/workspace") {
		t.Fatal("catalog reused after a new sign-in")
	}
	verified := ProviderCheck{OK: true, Models: []string{"gpt-one"}, EffortByModel: map[string][]string{"gpt-one": {"high"}}}
	for _, invalid := range []ProviderCheck{
		{OK: true, PartialModels: true, Models: verified.Models},
		{OK: true, SignInRequired: true, Models: verified.Models},
		{OK: true, CachedModels: true, Models: verified.Models},
		{Models: verified.Models},
		{OK: true},
	} {
		h.saveTeamCatalog(key, p.ID, verified)
		h.saveTeamCatalog(key, p.ID, invalid)
		if _, ok := h.teamCatalog(key); ok {
			t.Fatalf("invalid result was cached: %+v", invalid)
		}
	}
	h.saveTeamCatalog(key, p.ID, verified)
	first, ok := h.teamCatalog(key)
	if !ok || !first.OK {
		t.Fatal("verified catalog was not reused")
	}
	first.Models[0] = "mutated"
	first.EffortByModel["gpt-one"][0] = "mutated"
	second, ok := h.teamCatalog(key)
	if !ok || second.Models[0] != "gpt-one" || second.EffortByModel["gpt-one"][0] != "high" {
		t.Fatal("catalog cache exposed mutable values")
	}
	h.teamCatalogMu.Lock()
	e := h.teamCatalogs[key]
	e.checkedAt = time.Now().Add(-31 * time.Second)
	h.teamCatalogs[key] = e
	h.teamCatalogMu.Unlock()
	if _, ok := h.teamCatalog(key); ok {
		t.Fatal("expired catalog was reused")
	}
}

func TestTeamCatalogParallelChecksReuseDiscoveryButRecheckSignIn(t *testing.T) {
	dir := t.TempDir()
	testcli.SetHome(t, dir)
	binary := filepath.Join(dir, "fixture-agent")
	script := `#!/bin/sh
set -eu
echo "$1" >> "$STATE/$ID"
if [ "$1" = login ]; then
  if [ -f "$STATE/denied-$ID" ]; then echo "Not logged in" >&2; exit 1; fi
  while [ ! -f "$STATE/$OTHER" ]; do sleep 0.02; done
  echo "Logged in"
  exit 0
fi
[ "$1" = app-server ] || exit 1
IFS= read -r init
printf '%s\n' '{"id":1,"result":{}}'
IFS= read -r initialized
IFS= read -r first
printf '%s\n' '{"id":2,"result":{"data":[{"id":"core","isDefault":true},{"id":"extra"}]}}'
IFS= read -r config
printf '%s\n' '{"id":22,"result":{"config":{}}}'
`
	binary = testcli.Script(t, binary, script)
	h := NewHarness(&Store{Dir: dir})
	defer h.Close()
	agent := func(id, other string) Provider {
		return Provider{ID: id, Kind: "codex", Name: id, Binary: binary, Env: map[string]string{"ID": id, "STATE": dir, "OTHER": other}}
	}
	a, b := agent("first", "second"), agent("second", "first")
	if err := h.Configure(AgentRequest{Providers: []Provider{a, b}}); err != nil {
		t.Fatal(err)
	}
	team := model.Team{Coordinator: model.TeamRole{Provider: a.ID, Model: "core"}, Implementation: model.TeamRole{Provider: b.ID, Model: "core"}, Review: &model.TeamRole{Provider: b.ID, Model: "extra"}}
	thread := model.Thread{Repo: dir, WorkspacePath: dir, Team: &team}
	cfg := h.currentAppSettings()
	cfg.AgentWorkspaceTrustEnabled = false
	check := func() error {
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		defer cancel()
		return h.checkTeamMembers(ctx, thread, cfg, "coordinator", "implementation", "review")
	}
	counts := func(id string, logins, discovery int) {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(dir, id))
		if err != nil || strings.Count(string(data), "login\n") != logins || strings.Count(string(data), "app-server\n") != discovery {
			t.Fatalf("%s log %q, want login=%d discovery=%d: %v", id, data, logins, discovery, err)
		}
	}
	if err := check(); err != errAgentFolderTrustRequired {
		t.Fatalf("untrusted folder: %v", err)
	}
	key, err := agentFolderTrustKey(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err = h.db.SetSetting(key, "trusted"); err != nil {
		t.Fatal(err)
	}
	if err := check(); err != nil {
		t.Fatal(err)
	}
	counts(a.ID, 1, 1)
	counts(b.ID, 1, 1)
	if err := check(); err != nil {
		t.Fatal(err)
	}
	counts(a.ID, 2, 1)
	counts(b.ID, 2, 1)
	h.discardTeamCatalog(a.ID)
	listed, err := h.Models(t.Context(), AgentRequest{Providers: []Provider{a}, Cwd: dir})
	if err != nil || !listed.OK {
		t.Fatal(listed, err)
	}
	if err = check(); err != nil {
		t.Fatal(err)
	}
	counts(a.ID, 3, 2)
	counts(b.ID, 3, 1)
	team.Review.Model = "unknown"
	if err = check(); err == nil || !strings.Contains(err.Error(), "review") {
		t.Fatalf("unlisted model was not rechecked: %v", err)
	}
	counts(b.ID, 4, 2)
	team.Review.Model = "extra"
	for _, id := range []string{a.ID, b.ID} {
		if err = os.WriteFile(filepath.Join(dir, "denied-"+id), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err = check(); err == nil || !strings.Contains(err.Error(), "coordinator") {
		t.Fatalf("missing first failure in role order: %v", err)
	}
	counts(a.ID, 5, 2)
	counts(b.ID, 5, 2)
	for _, id := range []string{a.ID, b.ID} {
		if err = os.Remove(filepath.Join(dir, "denied-"+id)); err != nil {
			t.Fatal(err)
		}
	}
	if err = check(); err != nil {
		t.Fatal(err)
	}
	counts(a.ID, 6, 3)
	counts(b.ID, 6, 3)
}
