package jira

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func serverClient(t *testing.T, handler http.HandlerFunc) Client {
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return Client{Client: tracker.Client{URL: srv.URL, HTTP: srv.Client()}, AuthType: "server"}
}

func TestWorklogsKeepOwnEntriesInPeriod(t *testing.T) {
	c := serverClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/api/2/myself":
			fmt.Fprint(w, `{"key":"JIRAUSER1","name":"ivan","displayName":"Иван"}`)
		case "/rest/api/2/configuration":
			fmt.Fprint(w, `{"timeTrackingConfiguration":{"workingHoursPerDay":7.5}}`)
		case "/rest/api/2/search":
			body, _ := io.ReadAll(r.Body)
			if !strings.Contains(string(body), "worklogAuthor = currentUser()") {
				t.Error(string(body))
			}
			fmt.Fprint(w, `{"total":1,"issues":[{"key":"APP-1","fields":{"summary":"Search"}}]}`)
		case "/rest/api/2/issue/APP-1/worklog":
			fmt.Fprint(w, `{"total":4,"worklogs":[
 {"id":"1","author":{"key":"JIRAUSER1","name":"ivan"},"started":"2026-12-22T00:00:00.000+0300","timeSpentSeconds":1800,"comment":"Созвон"},
 {"id":"2","author":{"key":"JIRAUSER2","name":"olga"},"started":"2026-12-22T00:00:00.000+0300","timeSpentSeconds":3600},
 {"id":"3","author":{"key":"JIRAUSER1","name":"ivan"},"started":"2026-12-28T00:00:00.000+0300","timeSpentSeconds":3600},
 {"id":"4","author":{"key":"JIRAUSER1","name":"ivan"},"started":"2026-12-21T09:00:00.000+0300","timeSpentSeconds":60}]}`)
		default:
			t.Error(r.URL)
			http.NotFound(w, r)
		}
	})
	got, err := c.Worklogs(context.Background(), "2026-12-21", "2026-12-27")
	if err != nil {
		t.Fatal(err)
	}
	want := []Worklog{
		{ID: "4", Key: "APP-1", Title: "Search", Date: "2026-12-21", Started: "2026-12-21T09:00:00.000+0300", Seconds: 60},
		{ID: "1", Key: "APP-1", Title: "Search", Date: "2026-12-22", Started: "2026-12-22T00:00:00.000+0300", Seconds: 1800, Comment: "Созвон"},
	}
	if got.HoursPerDay != 7.5 || !reflect.DeepEqual(got.Worklogs, want) {
		t.Fatalf("%+v", got)
	}
	if _, err := c.Worklogs(context.Background(), "2026-12-27", "2026-12-21"); err == nil {
		t.Error("reversed period accepted")
	}
}

func TestSaveWorklog(t *testing.T) {
	var calls []string
	failOn := ""
	c := serverClient(t, func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Started          string
			TimeSpentSeconds int
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		call := strings.TrimSpace(r.Method + " " + r.URL.Path + "?" + r.URL.RawQuery + " " + body.Started)
		calls = append(calls, call)
		if failOn != "" && strings.HasPrefix(body.Started, failOn) {
			w.WriteHeader(400)
			fmt.Fprint(w, `{"errorMessages":["Period is closed"]}`)
			return
		}
		w.WriteHeader(201)
		fmt.Fprint(w, `{}`)
	})
	zone := time.FixedZone("MSK", 3*3600)
	now := time.Date(2026, 12, 24, 10, 30, 0, 0, zone)
	ctx := context.Background()
	remaining := 6 * 3600
	run := func(change WorklogChange, want ...string) WorklogResult {
		t.Helper()
		calls = nil
		result := c.SaveWorklog(ctx, change, now)
		if !reflect.DeepEqual(calls, want) {
			t.Errorf("calls %q, want %q", calls, want)
		}
		return result
	}
	base := "/rest/api/2/issue/APP-1/worklog"
	if result := run(WorklogChange{Key: "APP-1", Dates: []string{"2026-12-23", "2026-12-24"}, Seconds: 7200, Remaining: &remaining},
		"POST "+base+"?adjustEstimate=leave 2026-12-23T12:00:00.000+0300",
		"POST "+base+"?adjustEstimate=new&newEstimate=360m 2026-12-24T10:30:00.000+0300"); !result.OK {
		t.Error(result.Error)
	}
	run(WorklogChange{ID: "7", FromKey: "APP-1", Key: "APP-1", Dates: []string{"2026-12-22"}, Started: "2026-12-22T00:00:00.000+0300", Seconds: 60},
		"PUT "+base+"/7?adjustEstimate=auto 2026-12-22T00:00:00.000+0300")
	run(WorklogChange{ID: "7", FromKey: "APP-2", Key: "APP-1", Dates: []string{"2026-12-22"}, Seconds: 60},
		"POST "+base+"?adjustEstimate=auto 2026-12-22T12:00:00.000+0300",
		"DELETE /rest/api/2/issue/APP-2/worklog/7?adjustEstimate=auto")
	failOn = "2026-12-23"
	result := run(WorklogChange{Key: "APP-1", Dates: []string{"2026-12-22", "2026-12-23", "2026-12-24"}, Seconds: 60},
		"POST "+base+"?adjustEstimate=auto 2026-12-22T12:00:00.000+0300",
		"POST "+base+"?adjustEstimate=auto 2026-12-23T12:00:00.000+0300")
	if result.OK || result.Error != "Period is closed" || !reflect.DeepEqual(result.Saved, []string{"2026-12-22"}) {
		t.Errorf("%+v", result)
	}
	for _, change := range []WorklogChange{{Key: "../x", Dates: []string{"2026-12-22"}, Seconds: 60}, {Key: "APP-1", Dates: []string{"bad"}, Seconds: 60}, {Key: "APP-1", Seconds: 60}, {Key: "APP-1", Dates: []string{"2026-12-22"}, Seconds: 90000}} {
		if result := run(change); result.OK {
			t.Errorf("accepted %+v", change)
		}
	}
}

func TestBoardConfigAndView(t *testing.T) {
	var mu sync.Mutex
	queries := map[string]int{}
	c := serverClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/agile/1.0/board/5/configuration":
			fmt.Fprint(w, `{"name":"Kanban","type":"kanban","subQuery":{"query":"resolution is EMPTY"},"columnConfig":{"columns":[{"name":"Backlog","statuses":[]},{"name":"To do","statuses":[{"id":"1"}]},{"name":"Doing","statuses":[{"id":"2"},{"id":"3"}]}]},"ranking":{"rankCustomFieldId":10}}`)
		case "/rest/greenhopper/1.0/rapidviewconfig/editmodel.json":
			fmt.Fprint(w, `{"quickFilterConfig":{"quickFilters":[{"id":9,"name":"Иван","query":"assignee = ivan"}]},"swimlanesConfig":{"swimlaneStrategy":"custom","swimlanes":[{"id":1,"name":"Срочно","query":"priority = Blocker"},{"id":2,"name":"Остальные","query":"","isDefault":true}]}}`)
		case "/rest/greenhopper/1.0/xboard/work/allData.json":
			fmt.Fprint(w, `{"issuesData":{"issues":[{"key":"APP-1","timeInColumn":{"enteredStatus":1798000000000}}]}}`)
		case "/rest/agile/1.0/board/5/issue":
			q := r.URL.Query()
			mu.Lock()
			queries[q.Get("jql")]++
			mu.Unlock()
			switch {
			case q.Get("maxResults") == "0":
				fmt.Fprint(w, `{"total":346,"issues":[]}`)
			case strings.Contains(q.Get("jql"), "Blocker"):
				fmt.Fprint(w, `{"total":1,"issues":[{"key":"APP-2"}]}`)
			default:
				fmt.Fprint(w, `{"total":2,"issues":[{"key":"APP-1","fields":{"summary":"A","epic":{"key":"APP-9","name":"Эпик"},"fixVersions":[{"name":"1.0"}]}},{"key":"APP-2","fields":{"summary":"B"}}]}`)
			}
		default:
			http.NotFound(w, r)
		}
	})
	ctx := context.Background()
	fallback := serverClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/agile/1.0/board/5/configuration":
			fmt.Fprint(w, `{"name":"Kanban","columnConfig":{"columns":[{"name":"To do","statuses":[{"id":"1"}]}]}}`)
		case "/rest/greenhopper/1.0/xboard/config.json":
			fmt.Fprint(w, `{"currentViewConfig":{"swimlaneStrategy":"project","quickFilters":[{"id":4,"name":"Mine","query":"assignee = currentUser()"}]}}`)
		default:
			w.WriteHeader(403)
		}
	})
	if cfg, err := fallback.BoardConfig(ctx, 5); err != nil || cfg.LaneStrategy != "project" || len(cfg.QuickFilters) != 1 || cfg.QuickFilters[0].ID != "4" {
		t.Fatalf("%+v %v", cfg, err)
	}
	for _, tc := range []struct {
		name, shown string
		columns     int
	}{
		{"Список задач", `[{"statusIds":["2"]}]`, 1},
		{"Backlog", `[{"statusIds":[1]},{"statusIds":[2]}]`, 2},
		{"Backlog", `[]`, 2},
		{"To do", `[{"statusIds":["2"]}]`, 2},
	} {
		kanplan := serverClient(t, func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/rest/agile/1.0/board/5/configuration":
				fmt.Fprintf(w, `{"type":"kanban","columnConfig":{"columns":[{"name":%q,"statuses":[{"id":"1"}]},{"name":"Doing","statuses":[{"id":"2"}]}]}}`, tc.name)
			case "/rest/greenhopper/1.0/xboard/work/allData.json":
				fmt.Fprintf(w, `{"columnsData":{"columns":%s}}`, tc.shown)
			default:
				w.WriteHeader(403)
			}
		})
		if cfg, err := kanplan.BoardConfig(ctx, 5); err != nil || len(cfg.Columns) != tc.columns || cfg.Columns[len(cfg.Columns)-1].Name != "Doing" {
			t.Errorf("%s %s: %+v %v", tc.name, tc.shown, cfg.Columns, err)
		}
	}
	cfg, err := c.BoardConfig(ctx, 5)
	if err != nil {
		t.Fatal(err)
	}
	if len(cfg.Columns) != 2 || cfg.Rank != 10 || len(cfg.QuickFilters) != 1 || cfg.QuickFilters[0].JQL != "assignee = ivan" || cfg.LaneStrategy != "custom" || len(cfg.Lanes) != 2 || cfg.Lanes[1].JQL != "" {
		t.Fatalf("%+v", cfg)
	}
	scope := BoardScope{Board: 5, Type: cfg.Type, SubQuery: cfg.SubQuery, Columns: cfg.Columns, Lanes: cfg.Lanes, Filters: []string{"assignee = ivan"}}
	view, err := c.BoardView(ctx, scope, "site", "Site")
	if err != nil {
		t.Fatal(err)
	}
	if totals, err := c.BoardTotals(ctx, scope); err != nil || !reflect.DeepEqual(totals, []int{346, 346}) {
		t.Errorf("%v %v", totals, err)
	}
	if times := c.BoardStatusTimes(ctx, 5); len(times) != 1 || times["APP-1"] == "" {
		t.Error(times)
	}
	if view.LaneByKey["APP-1"] != "2" || view.LaneByKey["APP-2"] != "1" {
		t.Errorf("%+v", view)
	}
	first := view.Issues[0]
	if first.Epic == nil || first.Epic.Title != "Эпик" || first.FixVersions[0] != "1.0" {
		t.Errorf("%+v", first)
	}
	for _, jql := range []string{
		"status in (1, 2, 3) AND (resolution is EMPTY) AND (assignee = ivan)",
		"status in (1, 2, 3) AND (resolution is EMPTY) AND (assignee = ivan) AND (priority = Blocker)",
		"status in (2, 3) AND (resolution is EMPTY)",
	} {
		if queries[jql] != 1 {
			t.Errorf("%q in %v", jql, queries)
		}
	}
}

func TestPickedIssuesHaveTypes(t *testing.T) {
	failTypes := false
	c := serverClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/api/2/issue/picker":
			fmt.Fprint(w, `{"sections":[{"issues":[{"key":"APP-2","summaryText":"Second"},{"key":"APP-1","summaryText":"First"}]},{"issues":[{"key":"APP-2","summaryText":"Second"}]}]}`)
		case "/rest/api/2/search":
			body, _ := io.ReadAll(r.Body)
			if !strings.Contains(string(body), `issuekey in (\"APP-2\", \"APP-1\")`) {
				t.Error(string(body))
			}
			if failTypes {
				http.Error(w, "unavailable", http.StatusServiceUnavailable)
				return
			}
			fmt.Fprint(w, `{"total":2,"issues":[{"key":"APP-1","fields":{"summary":"First","issuetype":{"name":"Bug"}}},{"key":"APP-2","fields":{"summary":"Second","issuetype":{"name":"Story"}}}]}`)
		default:
			t.Error(r.URL)
			http.NotFound(w, r)
		}
	})
	for _, want := range [][]IssueRef{
		{{Key: "APP-2", Title: "Second", Type: "Story"}, {Key: "APP-1", Title: "First", Type: "Bug"}},
		{{Key: "APP-2", Title: "Second"}, {Key: "APP-1", Title: "First"}},
	} {
		got, err := c.PickIssues(context.Background(), "app")
		if err != nil || !reflect.DeepEqual(got, want) {
			t.Fatalf("%+v %v", got, err)
		}
		failTypes = true
	}
}
