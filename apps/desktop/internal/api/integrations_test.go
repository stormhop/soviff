package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/tracker"
)

type memorySecretStore struct {
	data map[string]string
}

func (m *memorySecretStore) Save(_ context.Context, service, account, secret string) error {
	if m.data == nil {
		m.data = map[string]string{}
	}
	m.data[service+"\x00"+account] = secret
	return nil
}

func (m *memorySecretStore) Load(_ context.Context, service, account string) (string, error) {
	v, ok := m.data[service+"\x00"+account]
	if !ok {
		return "", errors.New("Account is unavailable in Keychain")
	}
	return v, nil
}

func (m *memorySecretStore) Has(_ context.Context, service, account string) bool {
	_, ok := m.data[service+"\x00"+account]
	return ok
}

func (m *memorySecretStore) Delete(_ context.Context, service, account string) error {
	delete(m.data, service+"\x00"+account)
	return nil
}

func TestJiraIntegrationConnectTestAndDisconnect(t *testing.T) {
	prevStore := tracker.DefaultSecretStore
	prevHTTP := integrationHTTPClient
	mem := &memorySecretStore{}
	tracker.DefaultSecretStore = mem
	defer func() {
		tracker.DefaultSecretStore = prevStore
		integrationHTTPClient = prevHTTP
	}()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/rest/api/2/myself" && r.Header.Get("Authorization") == "Bearer pat-secret" {
			_ = json.NewEncoder(w).Encode(map[string]string{
				"key":          "jira-user-1",
				"displayName":  "Ada Lovelace",
				"emailAddress": "ada@example.com",
			})
			return
		}
		http.Error(w, "unauthorized", http.StatusUnauthorized)
	}))
	defer srv.Close()
	integrationHTTPClient = srv.Client()

	a := &API{}
	ctx := context.Background()

	res, err := a.integrationsRoute(ctx, "integrations/jira/connect", Request{
		Account: tracker.Account{
			Site:     srv.URL,
			Token:    "pat-secret",
			AuthType: "server",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	action := res.(JiraActionResult)
	if !action.OK || action.Status == nil || !action.Status.Connected || len(action.Status.Sites) != 1 {
		t.Fatalf("expected connected jira site, got %+v", action)
	}
	siteID := action.Status.Sites[0].ID

	testRes, err := a.integrationsRoute(ctx, "integrations/jira/test", Request{ID: siteID})
	if err != nil {
		t.Fatal(err)
	}
	if !testRes.(JiraActionResult).OK {
		t.Fatalf("expected test to pass, got %+v", testRes)
	}

	after, err := a.integrationsRoute(ctx, "integrations/jira/disconnect", Request{ID: siteID})
	if err != nil {
		t.Fatal(err)
	}
	status := after.(JiraConnectionStatus)
	if status.Connected || len(status.Sites) != 0 {
		t.Fatalf("expected disconnected status, got %+v", status)
	}
}
