package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestServiceEvents(t *testing.T) {
	secrets := useSecrets(t, nil)
	now := time.Now().UTC().Truncate(time.Second)
	at := func(minutes int) string { return now.Add(time.Duration(-minutes) * time.Minute).Format(time.RFC3339) }
	jiraAt := func(minutes int) string {
		return now.Add(time.Duration(-minutes) * time.Minute).Format("2006-01-02T15:04:05.000-0700")
	}
	round, forbidden := 1, false
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		q := r.URL.Query()
		switch path := r.URL.Path; {
		case path == "/api/v4/todos":
			fmt.Fprintf(w, `[
				{"id":1,"action_name":"review_requested","target_type":"MergeRequest","target_url":"https://lab.test/team/api/-/merge_requests/7","body":"Search","created_at":%q,"author":{"username":"kim","name":"Kim"},"project":{"path_with_namespace":"team/api"},"target":{"iid":7,"title":"Search"}},
				{"id":2,"action_name":"mentioned","target_type":"MergeRequest","target_url":"https://lab.test/team/api/-/merge_requests/7#note_52","body":"@me look","created_at":%q,"author":{"username":"kim","name":"Kim"},"project":{"path_with_namespace":"team/api"},"target":{"iid":7,"title":"Search"}},
				{"id":3,"action_name":"assigned","target_type":"Issue","target_url":"https://lab.test/x","created_at":"2020-01-01T00:00:00Z","project":{"path_with_namespace":"team/api"},"target":{"iid":1,"title":"Old"}}]`, at(30), at(20))
		case path == "/api/v4/merge_requests":
			if q.Get("updated_after") == "" {
				t.Error("the request must be limited by time")
			}
			if q.Get("scope") != "assigned_to_me" {
				fmt.Fprint(w, `[]`)
				return
			}
			fmt.Fprint(w, `[{"iid":7,"project_id":3,"title":"Search","web_url":"https://lab.test/team/api/-/merge_requests/7","user_notes_count":4,"references":{"full":"team/api!7"}}]`)
		case path == "/api/v4/projects/3/merge_requests/7/notes":
			extra := ""
			if round == 2 {
				extra = fmt.Sprintf(`{"id":60,"body":"One more","author":{"username":"bot"},"created_at":%q},`, now.Add(time.Minute).Format(time.RFC3339))
			}
			fmt.Fprintf(w, `[%s
				{"id":54,"body":"mine","author":{"username":"me"},"created_at":%q},
				{"id":53,"body":"<!-- bot:1 -->\n**Second**","author":{"username":"bot","name":"Review bot"},"created_at":%q},
				{"id":52,"body":"@me look","author":{"username":"kim"},"created_at":%q},
				{"id":51,"body":"First","author":{"username":"bot"},"created_at":%q},
				{"id":50,"body":"added 1 commit","system":true,"author":{"username":"kim"},"created_at":%q}]`, extra, at(1), at(5), at(20), at(25), at(26))
		case path == "/api/v3/notifications":
			if forbidden {
				w.WriteHeader(http.StatusForbidden)
				fmt.Fprint(w, `{"message":"Resource not accessible by personal access token"}`)
				return
			}
			fmt.Fprintf(w, `[
				{"id":"9","reason":"author","updated_at":%q,"subject":{"title":"Tags","type":"PullRequest","url":"https://api.github.test/repos/me/notes/pulls/18","latest_comment_url":"https://api.github.test/repos/me/notes/issues/comments/5"},"repository":{"full_name":"me/notes","html_url":"https://hub.test/me/notes"}},
				{"id":"10","reason":"author","updated_at":%q,"subject":{"title":"Own","type":"PullRequest","url":"https://api.github.test/repos/me/notes/pulls/19","latest_comment_url":"https://api.github.test/repos/me/notes/issues/comments/6"},"repository":{"full_name":"me/notes","html_url":"https://hub.test/me/notes"}},
				{"id":"11","reason":"ci_activity","updated_at":%q,"subject":{"title":"CI run failed for main branch","type":"CheckSuite"},"repository":{"full_name":"me/notes","html_url":"https://hub.test/me/notes"}}]`, at(3), at(3), at(4))
		case path == "/api/v3/repos/me/notes/issues/comments/5":
			fmt.Fprint(w, `{"body":"Nice","user":{"login":"sam"},"html_url":"https://hub.test/me/notes/pull/18#issuecomment-5"}`)
		case path == "/api/v3/repos/me/notes/issues/comments/6":
			fmt.Fprint(w, `{"body":"Mine","user":{"login":"me"}}`)
		case path == "/rest/api/2/myself":
			fmt.Fprint(w, `{"key":"JIRAUSER1","name":"me","displayName":"Me"}`)
		case path == "/rest/api/2/search":
			if !strings.Contains(string(body), "changelog") || !strings.Contains(string(body), "currentUser()") {
				t.Error(string(body))
			}
			fmt.Fprintf(w, `{"issues":[{"key":"APP-5","fields":{"summary":"Report","creator":{"key":"JIRAUSER2"},"created":"2020-01-01T00:00:00.000+0000","assignee":{"key":"JIRAUSER1"},
				"comment":{"comments":[{"id":"1","body":"Ready?","created":%q,"author":{"key":"JIRAUSER2","displayName":"Ann"}},{"id":"2","body":"Yes","created":%q,"author":{"key":"JIRAUSER1"}}]}},
				"changelog":{"histories":[{"id":"77","created":%q,"author":{"key":"JIRAUSER2","displayName":"Ann"},"items":[{"field":"status","fromString":"To do","toString":"In review"},{"field":"assignee","to":"JIRAUSER1"},{"field":"labels"}]}]}}]}`, jiraAt(9), jiraAt(8), jiraAt(10))
		default:
			t.Errorf("unexpected request %s", r.URL)
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	integrationHTTPClient = server.Client()
	host := strings.TrimPrefix(server.URL, "https://")
	raw, _ := json.Marshal(hostedAccounts{Accounts: []tracker.HostedAccount{
		{ID: "lab", Provider: "GitLab", Host: host, Login: "me", Token: "secret"}, {ID: "hub", Provider: "GitHub", Host: host, Login: "me", Token: "secret"},
	}})
	if err := secrets.Save(t.Context(), hostedService, "Soviff", string(raw)); err != nil {
		t.Fatal(err)
	}
	site, _ := json.Marshal(tracker.JiraStore{Sites: []tracker.JiraAccount{{ID: "jira", SiteURL: server.URL, Token: "secret", AuthType: "server"}}})
	if err := secrets.Save(t.Context(), jiraService, "Soviff", string(site)); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	var notices []store.Activity
	a.DeliverActivity = func(row store.Activity, _ AppSettings) error {
		notices = append(notices, row)
		return nil
	}
	first := model.Space{ID: "first", Name: "First", Accounts: map[string]string{"GitLab": "lab"}}
	work := model.Space{ID: "work", Name: "Work", Accounts: map[string]string{"GitLab": "lab", "GitHub": "hub", "Jira": "jira"}}
	saveSpaces(t, a, first, work)
	dir := t.TempDir()
	for _, args := range [][]string{{"init"}, {"remote", "add", "origin", "git@lab.test:team/api.git"}} {
		if _, err := git(dir, args...); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.db.AddProject(model.Project{ID: "api", Path: dir, SpaceID: "work"}); err != nil {
		t.Fatal(err)
	}
	list := func(want ...string) []store.Activity {
		t.Helper()
		rows, err := h.db.Activities()
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, row := range rows {
			if row.SpaceID != "work" {
				t.Errorf("%s belongs to %q", row.ID, row.SpaceID)
			}
			got = append(got, fmt.Sprintf("%s %s %s x%d", row.Service, row.Kind, row.Item, row.Count))
		}
		slices.Sort(got)
		slices.Sort(want)
		if !slices.Equal(got, want) {
			t.Fatalf("got\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
		}
		return rows
	}
	poll := func(at time.Time) {
		t.Helper()
		if err := a.pollServices(t.Context(), at, func() bool { return false }); err != nil {
			t.Fatal(err)
		}
		if failures := a.eventFailures.Load().(map[string]string); len(failures) > 0 && !forbidden {
			t.Fatal(failures)
		}
	}
	poll(now)
	rest := []string{
		"GitLab service.review !7 x1", "GitLab service.mention !7 x1", "GitHub service.comment #18 x1", "GitHub service.checks.failed  x1",
		"Jira service.comment APP-5 x1", "Jira service.status APP-5 x1", "Jira service.assigned APP-5 x1",
	}
	rows := list(append(rest, "GitLab service.comment !7 x2")...)
	at7 := slices.IndexFunc(rows, func(row store.Activity) bool { return row.Service == "GitLab" && row.Kind == "service.comment" })
	if row := rows[at7]; row.Body != "**Second**" || row.Actor != "Review bot" || !strings.HasSuffix(row.URL, "#note_53") || row.Context != "team/api" || row.ProjectID != "api" {
		t.Fatalf("%+v", row)
	}
	if unread, err := h.db.UnreadActivity(); err != nil || unread != len(rows) {
		t.Fatal(unread, err)
	}
	poll(now.Add(30 * time.Second))
	if len(notices) != 0 {
		t.Fatal("initial imports and duplicate events must be silent", notices)
	}
	list(append(rest, "GitLab service.comment !7 x2")...)
	if err := h.db.ChangeActivity("read", []string{rows[at7].ID}, ""); err != nil {
		t.Fatal(err)
	}
	round = 2
	poll(now.Add(2 * time.Minute))
	if len(notices) != 1 || notices[0].ID != rows[at7].ID || notices[0].Body != "One more" {
		t.Fatal("expected a notification for the new comment only", notices)
	}
	saved, err := h.db.ServiceActivity(notices[0].ID)
	if err != nil || saved == nil || saved.Body != notices[0].Body {
		t.Fatal(saved, err)
	}
	a.NotificationPermission = func(context.Context) (string, error) { return "blocked", nil }
	a.notifyServiceEvents(t.Context(), rows, false)
	if len(notices) != 1 {
		t.Fatal("system notifications disabled", notices)
	}
	a.NotificationPermission = func(context.Context) (string, error) { return "enabled", nil }
	a.notifyServiceEvents(t.Context(), rows, true)
	if len(notices) != 1 {
		t.Fatal("application in focus", notices)
	}
	list(append(rest, "GitLab service.comment !7 x1")...)
	if unread, _ := h.db.UnreadActivity(); unread != len(rows) {
		t.Fatal("a new comment must make the row unread again", unread)
	}
	forbidden = true
	poll(now.Add(4 * time.Minute))
	if len(notices) != 1 {
		t.Fatal("repeated service event", notices)
	}
	status, err := a.integrationsRoute(t.Context(), "integrations/events-status", Request{SpaceID: "work"})
	if err != nil || !strings.Contains(status.(map[string]string)["GitHub"], "notifications scope") || len(status.(map[string]string)) != 1 {
		t.Fatal(status, err)
	}
	work.MutedEvents = map[string]bool{"GitLab": true}
	work.Accounts = map[string]string{"GitLab": "lab", "Jira": "jira"}
	saveSpaces(t, a, first, work)
	list("Jira service.comment APP-5 x1", "Jira service.status APP-5 x1", "Jira service.assigned APP-5 x1")
	poll(now.Add(6 * time.Minute))
	list("Jira service.comment APP-5 x1", "Jira service.status APP-5 x1", "Jira service.assigned APP-5 x1")
}
