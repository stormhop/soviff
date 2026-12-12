package api

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
)

func TestSignInReadsOnlyCompleteProviderLinks(t *testing.T) {
	const google = "https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=fixture"
	var links []string
	output := accountSignInOutput{kind: "antigravity", publish: func(link string) { links = append(links, link) }}
	for _, line := range []string{"ignored " + google, google + "&state=duplicate", google + strings.Repeat("x", 17000), google} {
		data := []byte(line)
		_, _ = output.Write(data[:len(data)/2])
		_, _ = output.Write(data[len(data)/2:])
		if len(links) != 0 {
			t.Fatal("published an incomplete Google URL")
		}
		_, _ = output.Write([]byte("\r\n"))
	}
	if len(links) != 1 || links[0] != google {
		t.Fatal("the complete Google sign-in URL was not published exactly once")
	}
	for _, path := range []string{"/oauth/authorize", "/cai/oauth/authorize"} {
		if !validSignInURL("claude", "https://claude.ai"+path) {
			t.Fatalf("Claude sign-in path rejected: %s", path)
		}
	}
}

func TestAccountSignInCanBeCancelledWithoutChangingSelection(t *testing.T) {
	dir := t.TempDir()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("GEMINI_HOME", filepath.Join(home, ".gemini"))
	t.Setenv("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "true")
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
	profilePath, _, err := accounts.Path(dir, "antigravity", selected)
	if err != nil {
		t.Fatal(err)
	}
	credentialPath := filepath.Join(profilePath, ".gemini", "antigravity-cli", "antigravity-oauth-token")
	if err := os.MkdirAll(filepath.Dir(credentialPath), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(credentialPath, antigravityCredential("current@example.com"), 0600); err != nil {
		t.Fatal(err)
	}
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
	if _, err = call("remove", flow.AccountID, ""); err == nil {
		t.Fatal("cancelled sign-in left an empty account profile")
	}
	result, err = call("list", "", "")
	if err != nil || result.(accounts.Catalog).Active["antigravity"] != selected || len(result.(accounts.Catalog).Accounts) != 1 {
		t.Fatalf("remaining accounts: %+v, %v", result, err)
	}
}

func TestAntigravityAddSignInUpdatesDuplicateAndSelectsAccount(t *testing.T) {
	t.Run("id token", func(t *testing.T) {
		checkAntigravityReauthentication(t, antigravityCredentialAt("same@example.com", "google-subject", 1), antigravityCredentialAt("same@example.com", "google-subject", 2), false)
	})
	t.Run("opaque access token", func(t *testing.T) {
		checkAntigravityReauthentication(t, []byte(`{"access_token":"old"}`), []byte(`{"token":{"access_token":"new"}}`), true)
	})
}

func checkAntigravityReauthentication(t *testing.T, previous, refreshed []byte, opaque bool) {
	t.Helper()
	dir := t.TempDir()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("GEMINI_HOME", filepath.Join(home, ".gemini"))
	t.Setenv("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "true")
	tokenLiteral := strings.ReplaceAll(string(refreshed), "'", "'\\''")
	binary := filepath.Join(dir, "agy")
	script := "#!/bin/sh\n" +
		"echo 'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=unit-test'\n" +
		"read -r answer\n" +
		"mkdir -p \"$GEMINI_HOME/antigravity-cli\"\n" +
		"printf '%s' '" + tokenLiteral + "' > \"$GEMINI_HOME/antigravity-cli/antigravity-oauth-token\"\n"
	if err := os.WriteFile(binary, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	config := fmt.Sprintf(`[{"id":"antigravity","name":"Antigravity","kind":"acp","binary":%q,"args":["acp"]}]`, binary)
	if err := os.WriteFile(filepath.Join(dir, "agent-providers.json"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	stateStore := &Store{Dir: dir}
	h := NewHarness(stateStore)
	h.antigravityUserInfoTransport = antigravityRoundTrip(func(r *http.Request) (*http.Response, error) {
		if !opaque {
			t.Error("unexpected identity lookup for an ID token")
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"sub":"google-subject","email":"same@example.com","email_verified":true}`))}, nil
	})
	h.nativeAntigravityCredentials = &fakeAntigravityNativeStore{credential: antigravityNativeCredential{Contents: previous, Store: "fixture"}}
	t.Cleanup(h.Close)
	a := API{Store: stateStore, Harness: h}
	catalog, err := h.accountCatalog()
	if err != nil {
		t.Fatal(err)
	}
	account, err := catalog.Add(dir, "antigravity", "Existing", false)
	if err != nil {
		t.Fatal(err)
	}
	path, _, err := accounts.Path(dir, "antigravity", account.ID)
	if err != nil {
		t.Fatal(err)
	}
	credentialPath := filepath.Join(path, ".gemini", "antigravity-cli", "antigravity-oauth-token")
	if err := os.MkdirAll(filepath.Dir(credentialPath), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(credentialPath, previous, 0600); err != nil {
		t.Fatal(err)
	}
	if opaque {
		catalog.Accounts[0].Subject = "google-subject"
	}
	catalog.Active["antigravity"] = account.ID
	if err := h.saveAccountCatalog(catalog); err != nil {
		t.Fatal(err)
	}
	call := func(action, id, text string) (any, error) {
		return a.statusRoute(context.Background(), "accounts/manage", Request{Action: action, Provider: "antigravity", ID: id, Text: text})
	}
	result, err := call("add-and-sign-in", "", "")
	if err != nil {
		t.Fatal(err)
	}
	flow := result.(accountSignInState)
	deadline := time.Now().Add(3 * time.Second)
	for flow.URL == "" && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
		result, err = call("sign-in-status", flow.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		flow = result.(accountSignInState)
	}
	if flow.URL == "" {
		t.Fatal("no sign-in link was published")
	}
	if _, err := call("sign-in-answer", flow.ID, "authorization-code"); err != nil {
		t.Fatal(err)
	}
	deadline = time.Now().Add(3 * time.Second)
	for flow.Phase == "waiting" && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
		result, err = call("sign-in-status", flow.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		flow = result.(accountSignInState)
	}
	if flow.Phase != "signed-in" {
		t.Fatalf("sign-in phase: %+v", flow)
	}
	result, err = call("list", "", "")
	if err != nil {
		t.Fatal(err)
	}
	saved := result.(accounts.Catalog)
	if len(saved.Accounts) != 1 || saved.Active["antigravity"] != account.ID || saved.Accounts[0].Subject != "google-subject" {
		t.Fatalf("saved account selection: %+v", saved)
	}
	updated, err := os.ReadFile(credentialPath)
	if err != nil || string(updated) != string(refreshed) {
		t.Fatalf("refreshed profile credential = %q, %v", updated, err)
	}
	if got := h.antigravityNativeCredentialStore().(*fakeAntigravityNativeStore).credential.Contents; string(got) != string(refreshed) {
		t.Fatal("native login was not synced with the selected account")
	}
}
