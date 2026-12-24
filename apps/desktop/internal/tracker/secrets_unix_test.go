//go:build !windows

package tracker

import (
	"encoding/hex"
	"encoding/json"
	"testing"
)

func TestKeychainHexOutputRestoresJiraStore(t *testing.T) {
	want := JiraAccount{
		ID:          "server:https://jira.example.com:ivan",
		SiteURL:     "https://jira.example.com",
		Token:       "test-only",
		DisplayName: "jira.example.com · Иван",
		AccountID:   "ivan",
		AuthType:    "server",
	}
	data, err := json.Marshal(JiraStore{Sites: []JiraAccount{want}, ActiveSiteID: want.ID})
	if err != nil {
		t.Fatal(err)
	}
	store, err := parseJiraStore(decodeKeychainSecret(hex.EncodeToString(data)))
	if err != nil {
		t.Fatal(err)
	}
	if got, ok := store.Active(); !ok || got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestKeychainPlainSecretsStayUnchanged(t *testing.T) {
	for _, secret := range []string{"", "token", "deadbeef", "7b22", "d0b8d0b2", `{"sites":[]}`} {
		if got := decodeKeychainSecret(secret); got != secret {
			t.Errorf("got %q, want %q", got, secret)
		}
	}
}
