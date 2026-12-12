package api

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
)

func addAntigravityTestAccount(t *testing.T, root, name string, credential []byte) accounts.Account {
	t.Helper()
	catalog := accounts.Catalog{Active: map[string]string{}}
	account, err := catalog.Add(root, "antigravity", name, false)
	if err != nil {
		t.Fatal(err)
	}
	path, _, err := accounts.Path(root, "antigravity", account.ID)
	if err != nil {
		t.Fatal(err)
	}
	credentialPath := filepath.Join(path, ".gemini", "antigravity-cli", "antigravity-oauth-token")
	if err := os.MkdirAll(filepath.Dir(credentialPath), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(credentialPath, credential, 0600); err != nil {
		t.Fatal(err)
	}
	return account
}

func TestChatSendRestoresSelectedNativeAccountAndPreservesExternalChange(t *testing.T) {
	root := t.TempDir()
	h := NewHarness(&Store{Dir: root})
	defer h.Close()
	selected := antigravityCredentialAt("selected@example.com", "selected-subject", 1)
	external := antigravityCredentialAt("external@example.com", "external-subject", 2)
	account := addAntigravityTestAccount(t, root, "Selected", selected)
	defaultAccount := addAntigravityTestAccount(t, root, "System default", antigravityCredentialAt("default@example.com", "default-subject", 1))
	catalog, err := h.accountCatalog()
	if err != nil {
		t.Fatal(err)
	}
	catalog.Accounts = append(catalog.Accounts, account, defaultAccount)
	catalog.Active["antigravity"] = account.ID
	catalog.SystemDefault = map[string]string{"antigravity": defaultAccount.ID}
	if err := h.saveAccountCatalog(catalog); err != nil {
		t.Fatal(err)
	}
	native := &fakeAntigravityNativeStore{credential: antigravityNativeCredential{Contents: external, Store: "fixture"}}
	h.nativeAntigravityCredentials = native
	if err := h.saveAntigravityChatAuth(AntigravityChatAuthConfig{Method: "oauth-personal"}); err != nil {
		t.Fatal(err)
	}
	if err := h.prepareAntigravityChatSend(context.Background(), account.ID, []string{"HOME=/host", "GEMINI_HOME=/host/.gemini"}); err != nil {
		t.Fatal(err)
	}
	if string(native.credential.Contents) != string(selected) {
		t.Fatal("the selected account was not restored to the native store")
	}
	updated, err := h.accountCatalog()
	if err != nil {
		t.Fatal(err)
	}
	if updated.SystemDefault["antigravity"] != defaultAccount.ID || len(updated.Accounts) != 3 {
		t.Fatalf("external account was not preserved without replacing the existing default: %+v", updated)
	}
	var found bool
	for _, saved := range updated.Accounts {
		if saved.Subject == "external-subject" {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("external agy login was not backed up")
	}
}

func TestChatSendRefreshesSameIdentityAndLeavesLegacyHomePinned(t *testing.T) {
	root := t.TempDir()
	h := NewHarness(&Store{Dir: root})
	defer h.Close()
	selectedOld := antigravityCredentialAt("same@example.com", "same-subject", 1)
	selectedFresh := antigravityCredentialAt("same@example.com", "same-subject", 2)
	account := addAntigravityTestAccount(t, root, "Selected", selectedOld)
	defaultAccount := addAntigravityTestAccount(t, root, "System default", antigravityCredentialAt("default@example.com", "default-subject", 1))
	catalog, err := h.accountCatalog()
	if err != nil {
		t.Fatal(err)
	}
	catalog.Accounts = append(catalog.Accounts, account, defaultAccount)
	catalog.Active["antigravity"] = account.ID
	catalog.SystemDefault = map[string]string{"antigravity": defaultAccount.ID}
	if err := h.saveAccountCatalog(catalog); err != nil {
		t.Fatal(err)
	}
	native := &fakeAntigravityNativeStore{credential: antigravityNativeCredential{Contents: selectedFresh, Store: "fixture"}}
	h.nativeAntigravityCredentials = native
	if err := h.saveAntigravityChatAuth(AntigravityChatAuthConfig{Method: "oauth-personal"}); err != nil {
		t.Fatal(err)
	}
	profilePath, _, _ := accounts.Path(root, "antigravity", account.ID)
	profileGemini := filepath.Join(profilePath, ".gemini")
	legacyEnv := []string{"HOME=" + profilePath, "GEMINI_HOME=" + profileGemini, "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true"}
	if err := h.prepareAntigravityChatSend(context.Background(), account.ID, legacyEnv); err != nil {
		t.Fatal(err)
	}
	if string(native.credential.Contents) != string(selectedFresh) {
		t.Fatal("legacy profile changed the native login")
	}
	credentialPath := filepath.Join(profileGemini, "antigravity-cli", "antigravity-oauth-token")
	updated, err := os.ReadFile(credentialPath)
	if err != nil || string(updated) != string(selectedOld) {
		t.Fatalf("legacy profile credential changed: %q, %v", updated, err)
	}
	if err := h.prepareAntigravityChatSend(context.Background(), account.ID, []string{"HOME=/host", "GEMINI_HOME=/host/.gemini"}); err != nil {
		t.Fatal(err)
	}
	updated, err = os.ReadFile(credentialPath)
	if err != nil || string(updated) != string(selectedFresh) {
		t.Fatalf("native restore did not retain the refreshed token: %q, %v", updated, err)
	}
	owned, err := h.antigravityOwnedHomeEnv()
	if err != nil {
		t.Fatal(err)
	}
	if err := h.prepareAntigravityChatSend(context.Background(), account.ID, owned); err != nil {
		t.Fatal(err)
	}
	geminiHome, _ := envValue(owned, "GEMINI_HOME")
	ownedCredential, err := os.ReadFile(filepath.Join(geminiHome, "antigravity-cli", "antigravity-oauth-token"))
	if err != nil || string(ownedCredential) != string(selectedFresh) {
		t.Fatalf("owned Google login was not refreshed from selected account: %q, %v", ownedCredential, err)
	}
	if string(native.credential.Contents) != string(selectedFresh) {
		t.Fatal("owned home preparation changed the native store")
	}
	settings, err := os.ReadFile(filepath.Join(geminiHome, antigravityACPHome, "settings.json"))
	var settingsObject map[string]json.RawMessage
	if err != nil || json.Unmarshal(settings, &settingsObject) != nil || len(settingsObject["auth"]) == 0 {
		t.Fatalf("owned settings = %s, %v", settings, err)
	}
}
