package api

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/accounts"
)

func TestAccountSignInCanBeCancelledWithoutChangingSelection(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "agy")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\n"+
		"echo 'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=unit-test'\n"+
		"read -r answer\n"), 0700); err != nil {
		t.Fatal(err)
	}
	config := fmt.Sprintf(`[{"id":"antigravity","name":"Antigravity","kind":"acp","binary":%q,"args":["acp"]}]`, binary)
	if err := os.WriteFile(filepath.Join(dir, "agent-providers.json"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	stateStore := &Store{Dir: dir}
	h := NewHarness(stateStore)
	t.Cleanup(h.Close)
	a := API{Store: stateStore, Harness: h}
	call := func(action, id, name string) (any, error) {
		return a.statusRoute(context.Background(), "accounts/manage", Request{Action: action, Provider: "antigravity", ID: id, Name: name})
	}
	var catalog accounts.Catalog
	if result, err := call("add", "", "Current"); err != nil {
		t.Fatal(err)
	} else {
		catalog = result.(accounts.Catalog)
	}
	selected := catalog.Accounts[0].ID
	if _, err := call("select", selected, ""); err != nil {
		t.Fatal(err)
	}
	result, err := call("add-and-sign-in", "", "New Google profile")
	if err != nil {
		t.Fatal(err)
	}
	flow := result.(accountSignInState)
	if flow.AccountID == "" || flow.AccountID == selected || flow.Phase != "waiting" {
		t.Fatal(flow)
	}
	if _, err := call("remove", flow.AccountID, ""); err == nil {
		t.Fatal("removed an account during sign-in")
	}
	if _, err := call("sign-in", selected, ""); err == nil {
		t.Fatal("started a second sign-in for the same provider")
	}
	deadline := time.Now().Add(3 * time.Second)
	for flow.URL == "" && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
		result, err := call("sign-in-status", flow.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		flow = result.(accountSignInState)
	}
	if flow.URL == "" {
		t.Fatal("no sign-in link was published")
	}
	result, err = call("sign-in-cancel", flow.ID, "")
	if err != nil || result.(accountSignInState).Phase != "cancelled" || result.(accountSignInState).URL != "" {
		t.Fatalf("cancel result: %+v, %v", result, err)
	}
	result, err = call("remove", flow.AccountID, "")
	if err != nil || result.(accounts.Catalog).Active["antigravity"] != selected || len(result.(accounts.Catalog).Accounts) != 1 {
		t.Fatalf("remaining accounts: %+v, %v", result, err)
	}
}
