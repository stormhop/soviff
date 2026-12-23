package api

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestManagedLoginActivatesOnlyNewCodexAccount(t *testing.T) {
	c := accounts.Catalog{Active: map[string]string{"claude": "old", "codex": "old"}}
	identity := provider.AccountIdentity{Email: "person@example.test", OrganizationID: "org1", Organization: "Example"}
	for _, kind := range []string{"claude", "codex"} {
		a := accounts.Account{ID: kind + "1", Provider: kind}
		if err := updateManagedLogin(&c, kind, a.ID, &a, &identity); err != nil {
			t.Fatal(err)
		}
	}
	if len(c.Accounts) != 2 || c.Accounts[0].Name != identity.Email || c.Active["claude"] != "old" || c.Active["codex"] != "codex1" {
		t.Fatal(c)
	}
	newClaude := accounts.Account{ID: "claude2", Provider: "claude"}
	identity.Email = "PERSON@example.test"
	if err := updateManagedLogin(&c, "claude", newClaude.ID, &newClaude, &identity); err == nil || len(c.Accounts) != 2 {
		t.Fatal("duplicate account")
	}
	identity.OrganizationID = "org2"
	if err := updateManagedLogin(&c, "claude", newClaude.ID, &newClaude, &identity); err != nil {
		t.Fatal(err)
	}
	personal := accounts.Account{ID: "personal", Provider: "claude"}
	individual := provider.AccountIdentity{Email: identity.Email}
	if err := updateManagedLogin(&c, "claude", personal.ID, &personal, &individual); err != nil {
		t.Fatal(err)
	}
	c.Accounts[2].Name = "Work"
	if err := updateManagedLogin(&c, "claude", newClaude.ID, nil, &identity); err != nil || c.Accounts[2].Name != "Work" {
		t.Fatal(c, err)
	}
}

func TestManagedLoginCancelCleansStagedHomeAndPreservesSavedLogin(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "fixture-codex")
	path = testcli.Script(t, path, "#!/bin/sh\nrm -f \"$CODEX_HOME/auth.json\"\nprintf '%s\\n' 'https://auth.openai.com/oauth/authorize?state=fixture'\nread -r ignored\n")
	h := NewHarness(&Store{Dir: dir})
	t.Cleanup(h.Close)
	a := API{Store: h.store, Harness: h}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Kind: "codex", Name: "Codex", Binary: path}}}); err != nil {
		t.Fatal(err)
	}
	catalog, err := a.accountsRoute(context.Background(), Request{Provider: "codex", Action: "add", Name: "Saved"})
	if err != nil {
		t.Fatal(err)
	}
	saved := catalog.(accounts.Catalog).Accounts[0]
	savedHome, _, _ := accounts.Path(dir, "codex", saved.ID)
	auth := filepath.Join(savedHome, "auth.json")
	if err := os.WriteFile(auth, []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, action := range []string{"add-and-sign-in", "sign-in"} {
		value, err := a.accountsRoute(context.Background(), Request{Provider: "codex", Action: action, ID: saved.ID})
		if err != nil {
			t.Fatal(err)
		}
		flow := value.(accountSignInState)
		deadline := time.Now().Add(3 * time.Second)
		for flow.URL == "" && time.Now().Before(deadline) {
			time.Sleep(10 * time.Millisecond)
			flow, err = h.accountSignInAction(Request{Provider: "codex", Action: "pending-sign-in"})
			if err != nil {
				t.Fatal(err)
			}
		}
		if flow.URL == "" {
			t.Fatal("no browser link")
		}
		after, err := h.accountSignInAction(Request{Provider: "codex", Action: "sign-in-cancel", ID: flow.ID})
		if err != nil || after.Phase != "cancelled" || after.URL != "" {
			t.Fatal(after, err)
		}
		if got, err := os.ReadFile(auth); err != nil || string(got) != "existing" {
			t.Fatal("saved login changed", err)
		}
		staged, err := filepath.Glob(filepath.Join(savedHome, ".reauth-*"))
		if err != nil || len(staged) != 0 {
			t.Fatal(staged, err)
		}
		list, err := h.accountCatalog()
		if err != nil || len(list.Accounts) != 1 || list.Accounts[0].ID != saved.ID {
			t.Fatal(list, err)
		}
		if action == "add-and-sign-in" {
			pending, _, _ := accounts.Path(dir, "codex", flow.AccountID)
			if _, err := os.Stat(pending); !os.IsNotExist(err) {
				t.Fatal("abandoned profile remains")
			}
		}
	}
}
