package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestHostedGitLabMergeRequestLabelsRoutesScopeAndDelta(t *testing.T) {
	oldStore, oldClient := tracker.DefaultSecretStore, integrationHTTPClient
	tracker.DefaultSecretStore = &memorySecretStore{}
	t.Cleanup(func() {
		tracker.DefaultSecretStore = oldStore
		integrationHTTPClient = oldClient
	})
	var listCalls, puts atomic.Int32
	var server *httptest.Server
	server = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("PRIVATE-TOKEN") != "fixture" {
			t.Errorf("missing scoped GitLab token for %s", r.URL)
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /api/v4/projects/org/repo/merge_requests/12":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"iid": 12, "state": "opened", "sha": strings.Repeat("a", 40),
				"web_url":           server.URL + "/org/repo/-/merge_requests/12",
				"source_project_id": 7, "target_project_id": 7,
				"labels": []string{"keep", "remove"},
			})
		case "GET /api/v4/projects/org/repo/labels":
			listCalls.Add(1)
			if r.URL.Query().Get("include_ancestor_groups") != "true" || r.URL.Query().Get("search") != "new" {
				t.Errorf("incorrect existing-label lookup %s", r.URL)
			}
			fmt.Fprint(w, `[{"name":"new","color":"#12a4ef"}]`)
		case "PUT /api/v4/projects/org/repo/merge_requests/12":
			puts.Add(1)
			var body map[string]string
			if json.NewDecoder(r.Body).Decode(&body) != nil ||
				body["add_labels"] != "new" || body["remove_labels"] != "remove" || len(body) != 2 {
				t.Errorf("unexpected label delta %#v", body)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"iid": 12, "labels": []string{"keep", "new"},
			})
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	integrationHTTPClient = server.Client()
	account := tracker.HostedAccount{
		Provider: "GitLab", ID: "fixture-account", Host: strings.TrimPrefix(server.URL, "https://"),
		Login: "developer", Token: "fixture",
	}
	encoded, err := json.Marshal(hostedAccounts{
		Accounts: []tracker.HostedAccount{account},
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := tracker.DefaultSecretStore.Save(ctx, hostedService, "Soviff", string(encoded)); err != nil {
		t.Fatal(err)
	}
	api := spaceAPI(t, map[string]string{"GitLab": account.ID})
	request := Request{
		Provider: "GitLab", SpaceID: "work", Account: tracker.Account{SiteID: account.ID}, Name: "org/repo", Offset: 12, LabelPage: 2, Search: "new",
	}
	value, err := api.hostedRoute(ctx, "hosted/inbox/labels", request)
	page, ok := value.(gitlab.MergeRequestLabelsPage)
	if err != nil || !ok || page.HasMore || len(page.Labels) != 1 || page.Labels[0].Name != "new" || page.Labels[0].Color != "12a4ef" {
		t.Fatalf("label page=%#v error=%v", value, err)
	}
	request.LabelChanges = gitlab.LabelChanges{Add: []string{"new"}, Remove: []string{"remove"}}
	value, err = api.hostedRoute(ctx, "hosted/inbox/labels/update", request)
	result, ok := value.(map[string][]string)
	if err != nil || !ok || len(result["labels"]) != 2 || result["labels"][0] != "keep" || result["labels"][1] != "new" || puts.Load() != 1 {
		t.Fatalf("label update=%#v puts=%d error=%v", value, puts.Load(), err)
	}
	bad := request
	bad.Account.SiteID = "stale"
	if _, err := api.hostedRoute(ctx, "hosted/inbox/labels/update", bad); err == nil || puts.Load() != 1 {
		t.Fatalf("stale account reached GitLab: puts=%d error=%v", puts.Load(), err)
	}
	if listCalls.Load() != 2 {
		t.Fatalf("existing labels checked %d times", listCalls.Load())
	}
}
