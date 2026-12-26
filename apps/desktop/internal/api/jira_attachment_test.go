package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestJiraAttachmentRequiresExactSiteAndIssue(t *testing.T) {
	oldStore, oldClient := tracker.DefaultSecretStore, integrationHTTPClient
	t.Cleanup(func() { tracker.DefaultSecretStore, integrationHTTPClient = oldStore, oldClient })
	tracker.DefaultSecretStore = &memorySecretStore{}
	image := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 0, 0, 0, 13, 'I', 'H', 'D', 'R', 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137}
	var requested []string
	integrationHTTPClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		requested = append(requested, r.URL.Host+" "+r.Header.Get("Authorization"))
		reply := func(status int, contentType string, body []byte) (*http.Response, error) {
			return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {contentType}}, Body: io.NopCloser(strings.NewReader(string(body))), Request: r}, nil
		}
		switch r.URL.Path {
		case "/rest/api/2/issue/APP-1":
			body, err := json.Marshal(map[string]any{"fields": map[string]any{"attachment": []any{
				map[string]any{"id": "7", "filename": "diagram.png", "mimeType": "image/png", "size": len(image), "content": "https://jira.example.test/secure/attachment/7/diagram.png"},
			}}})
			if err != nil {
				t.Fatal(err)
			}
			return reply(http.StatusOK, "application/json", body)
		case "/secure/attachment/7/diagram.png":
			return reply(http.StatusOK, "image/png", image)
		default:
			return reply(http.StatusNotFound, "text/plain", nil)
		}
	})}
	account := tracker.JiraAccount{ID: "site-a", SiteURL: "https://jira.example.test", Token: "jira-secret", AuthType: "server"}
	if err := tracker.SaveJiraStore(t.Context(), tracker.JiraStore{Sites: []tracker.JiraAccount{account}}); err != nil {
		t.Fatal(err)
	}
	request := func(siteID, key, id string) *httptest.ResponseRecorder {
		query := url.Values{"siteId": {siteID}, "key": {key}, "id": {id}}
		result := httptest.NewRecorder()
		(&API{}).ServeHTTP(result, httptest.NewRequest(http.MethodGet, "/api/jira/attachment?"+query.Encode(), nil))
		return result
	}
	response := request("site-a", "APP-1", "7")
	if response.Code != http.StatusOK || response.Header().Get("Content-Type") != "image/png" || string(response.Body.Bytes()) != string(image) {
		t.Fatalf("unexpected attachment response %d %q %q", response.Code, response.Header().Get("Content-Type"), response.Body.String())
	}
	if response.Header().Get("Cache-Control") != "no-store" || response.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("unsafe response headers %+v", response.Header())
	}
	if got := strings.Join(requested, "|"); got != "jira.example.test Bearer jira-secret|jira.example.test Bearer jira-secret" {
		t.Fatalf("unexpected upstream requests %q", got)
	}
	requested = nil
	for _, invalid := range [][3]string{{"", "APP-1", "7"}, {"all", "APP-1", "7"}, {"site-b", "APP-1", "7"}, {"site-a", "APP-2", "7"}, {"site-a", "APP-1", "8"}} {
		result := request(invalid[0], invalid[1], invalid[2])
		if result.Code != http.StatusNotFound {
			t.Errorf("accepted site/key/attachment %q: %d", invalid, result.Code)
		}
	}
	if got := strings.Join(requested, "|"); got != "jira.example.test Bearer jira-secret|jira.example.test Bearer jira-secret" {
		t.Fatalf("unexpected requests for invalid attachments %q", got)
	}
}

func TestJiraAttachmentRejectsExternalContentURL(t *testing.T) {
	oldStore, oldClient := tracker.DefaultSecretStore, integrationHTTPClient
	t.Cleanup(func() { tracker.DefaultSecretStore, integrationHTTPClient = oldStore, oldClient })
	tracker.DefaultSecretStore = &memorySecretStore{}
	var requested []string
	integrationHTTPClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		requested = append(requested, r.URL.Host+" "+r.URL.Path)
		body, err := json.Marshal(map[string]any{"fields": map[string]any{"attachment": []any{
			map[string]any{"id": "7", "filename": "diagram.png", "mimeType": "image/png", "size": 33, "content": "https://evil.example/secure/attachment/7/diagram.png"},
		}}})
		if err != nil {
			t.Fatal(err)
		}
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(string(body))), Request: r}, nil
	})}
	account := tracker.JiraAccount{ID: "site-a", SiteURL: "https://jira.example.test", Token: "jira-secret", AuthType: "server"}
	if err := tracker.SaveJiraStore(context.Background(), tracker.JiraStore{Sites: []tracker.JiraAccount{account}}); err != nil {
		t.Fatal(err)
	}
	query := url.Values{"siteId": {"site-a"}, "key": {"APP-1"}, "id": {"7"}}
	response := httptest.NewRecorder()
	(&API{}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/jira/attachment?"+query.Encode(), nil))
	if response.Code != http.StatusNotFound || len(requested) != 1 || requested[0] != "jira.example.test /rest/api/2/issue/APP-1" {
		t.Fatalf("external content was requested: status=%d requests=%v", response.Code, requested)
	}
	if json.Valid(response.Body.Bytes()) {
		t.Fatal("attachment error body must not expose upstream metadata")
	}
}
