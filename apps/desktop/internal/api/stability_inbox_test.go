package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

type jsonMap = map[string]any

func eventServer(t *testing.T, handler http.HandlerFunc) *API {
	t.Helper()
	secrets := useSecrets(t, nil)
	server := httptest.NewTLSServer(handler)
	t.Cleanup(server.Close)
	integrationHTTPClient = server.Client()
	host := strings.TrimPrefix(server.URL, "https://")
	raw, _ := json.Marshal(hostedAccounts{Accounts: []tracker.HostedAccount{
		{ID: "hub", Provider: "GitHub", Host: host, Login: "me", Token: "sample"},
		{ID: "lab", Provider: "GitLab", Host: host, Login: "me", Token: "sample"},
	}})
	if err := secrets.Save(t.Context(), hostedService, "Soviff", string(raw)); err != nil {
		t.Fatal(err)
	}
	site, _ := json.Marshal(tracker.JiraStore{Sites: []tracker.JiraAccount{{ID: "jira", SiteURL: server.URL, Token: "sample", AuthType: "server"}}})
	if err := secrets.Save(t.Context(), jiraService, "Soviff", string(site)); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	t.Cleanup(func() { h.Close() })
	return &API{Harness: h, Store: h.store}
}

func gitHubNotice(i int, at time.Time) jsonMap {
	return jsonMap{"id": strconv.Itoa(i), "reason": "mention", "updated_at": at.Format(time.RFC3339),
		"subject":    jsonMap{"title": "Topic " + strconv.Itoa(i), "type": "Issue", "url": "https://api.example.test/repos/one/team/issues/" + strconv.Itoa(i)},
		"repository": jsonMap{"full_name": "one/team", "html_url": "https://example.test/one/team"}}
}

func TestServiceEventsReadEveryPage(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	a := eventServer(t, func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		index := 0
		if q.Get("page") == "2" {
			index = 50
		}
		var rows []jsonMap
		switch r.URL.Path {
		case "/api/v3/notifications":
			since, err := time.Parse(time.RFC3339, q.Get("since"))
			if err != nil {
				t.Error(err)
			}
			for i := index + 1; i <= min(index+50, 51); i++ {
				stamp := now.Add(-time.Duration(i) * time.Minute)
				if stamp.After(since) {
					rows = append(rows, gitHubNotice(i, stamp))
				}
			}
			if len(rows) == 50 {
				w.Header().Set("Link", "<https://"+r.Host+r.URL.String()+"&page=2>; rel=\"next\"")
			}
		case "/api/v4/todos":
			for i := index + 1; i <= min(index+50, 51); i++ {
				rows = append(rows, jsonMap{"id": i, "action_name": "mentioned", "target_type": "Issue", "target_url": "https://lab.test/group/repo/-/issues/" + strconv.Itoa(i), "created_at": now.Add(-time.Duration(i) * time.Minute).Format(time.RFC3339), "author": jsonMap{"username": "bob"}, "project": jsonMap{"path_with_namespace": "group/repo"}, "target": jsonMap{"iid": i, "title": "Todo " + strconv.Itoa(i)}})
			}
			if index == 0 {
				w.Header().Set("X-Next-Page", "2")
			}
		case "/api/v4/merge_requests":
			fmt.Fprint(w, "[]")
			return
		case "/rest/api/2/myself":
			json.NewEncoder(w).Encode(jsonMap{"key": "USR1", "name": "me", "displayName": "Me"})
			return
		case "/rest/api/2/search":
			var opts struct {
				StartAt    int
				MaxResults int
			}
			if err := json.NewDecoder(r.Body).Decode(&opts); err != nil {
				t.Error(err)
			}
			for i := opts.StartAt + 1; i <= min(opts.StartAt+opts.MaxResults, 51); i++ {
				rows = append(rows, jsonMap{"key": "AUD-" + strconv.Itoa(i), "fields": jsonMap{"summary": "Task", "assignee": jsonMap{"key": "USR1"}, "creator": jsonMap{"key": "USR2"}, "created": now.Add(-time.Duration(i) * time.Minute).Format("2006-01-02T15:04:05.000-0700")}})
			}
			json.NewEncoder(w).Encode(jsonMap{"issues": rows, "startAt": opts.StartAt, "maxResults": opts.MaxResults, "total": 51})
			return
		default:
			t.Errorf("unknown API path %s", r.URL)
			http.NotFound(w, r)
			return
		}
		json.NewEncoder(w).Encode(rows)
	})
	space := model.Space{ID: "first", Name: "First", Accounts: map[string]string{"GitHub": "hub", "GitLab": "lab", "Jira": "jira"}}
	saveSpaces(t, a, space)
	for _, step := range []time.Duration{0, 2 * time.Minute, 8 * time.Minute} {
		if err := a.pollServices(t.Context(), now.Add(step), func() bool { return false }); err != nil {
			t.Fatal(err)
		}
		if errors := a.eventFailures.Load().(map[string]string); len(errors) > 0 {
			t.Fatal(errors)
		}
		events, err := a.Harness.DB().Activities()
		if err != nil {
			t.Fatal(err)
		}
		stored := map[string]int{}
		for _, e := range events {
			stored[e.Service]++
		}
		if step == 8*time.Minute {
			for _, s := range []string{"GitHub", "GitLab", "Jira"} {
				if stored[s] != 51 {
					t.Errorf("%s reached %d/51", s, stored[s])
				}
			}
		}
	}
}

func TestServiceEventsIgnoreDisconnectedAccount(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	a := eventServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v3/notifications" {
			http.NotFound(w, r)
			return
		}
		close(entered)
		select {
		case <-release:
		case <-time.After(4 * time.Second):
		}
		json.NewEncoder(w).Encode([]jsonMap{gitHubNotice(1, time.Now().Add(-1*time.Minute))})
	})
	defer unblock()
	space := model.Space{ID: "first", Name: "First", Accounts: map[string]string{"GitHub": "hub"}}
	saveSpaces(t, a, space)
	done := make(chan error, 1)
	go func() { done <- a.pollServices(t.Context(), time.Now(), func() bool { return false }) }()
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("poll was not sent")
	}
	space.Accounts = nil
	saveSpaces(t, a, space)
	settings, err := a.GetSettings()
	if err != nil || settings.Spaces[0].Accounts["GitHub"] != "" {
		t.Fatal("still connected", err)
	}
	unblock()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if err := a.pollServices(t.Context(), time.Now().Add(2*time.Minute), func() bool { return false }); err != nil {
		t.Fatal(err)
	}
	if unread, err := a.Harness.DB().UnreadActivity(); err != nil || unread != 0 {
		t.Fatal(unread, err)
	}
	events, err := a.Harness.DB().Activities()
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range events {
		if e.AccountID == "hub" {
			t.Errorf("detached account still visible: %s %s", e.AccountID, e.Item)
		}
	}
}
