package jira

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEditAndRank(t *testing.T) {
	var saved, ranked bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET /rest/api/3/issue/ATL-42":
			fmt.Fprint(w, `{"fields":{"customfield_10":3,"summary":"Title"},"editmeta":{"fields":{"customfield_10":{"name":"Points","operations":["set"]},"summary":{"name":"Title","operations":["set"]},"locked":{"operations":["add"]}}}}`)
		case "PUT /rest/api/3/issue/ATL-42":
			var payload struct{ Fields map[string]any }
			if json.NewDecoder(r.Body).Decode(&payload) != nil || len(payload.Fields) != 1 || payload.Fields["customfield_10"] != float64(5) {
				t.Error(payload)
			}
			saved = true
			w.WriteHeader(204)
		case "PUT /rest/agile/1.0/issue/rank":
			var payload struct {
				RankAfterIssue    string
				RankCustomFieldID int
			}
			if json.NewDecoder(r.Body).Decode(&payload) != nil || payload.RankAfterIssue != "ATL-41" || payload.RankCustomFieldID != 10 {
				t.Error(payload)
			}
			ranked = true
			w.WriteHeader(204)
		default:
			t.Error(r.URL)
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	c := Client{Client: tracker.Client{URL: srv.URL, HTTP: srv.Client()}}
	ctx := context.Background()
	if err := c.UpdateIssue(ctx, "ATL-42", IssueUpdate{Fields: map[string]any{"locked": "test"}}); err == nil {
		t.Fatal("read-only update accepted")
	}
	if err := c.UpdateIssue(ctx, "ATL-42", IssueUpdate{Fields: map[string]any{"customfield_10": 5}}); err != nil {
		t.Fatal(err)
	}
	if err := c.Rank(ctx, "ATL-42", "", "ATL-41", 10); err != nil {
		t.Fatal(err)
	}
	if !saved || !ranked {
		t.Fatal("missing write")
	}
}

func TestBoardScopeAndPagination(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/agile/1.0/board/12/configuration":
			fmt.Fprint(w, `{"ranking":{"rankCustomFieldId":102},"columnConfig":{"columns":[{"name":"Ready","statuses":[{"id":"4"},{"id":"5"}]}]}}`)
		case "/rest/agile/1.0/board/12/issue":
			jql := r.URL.Query().Get("jql")
			if strings.Contains(jql, "updated DESC") || strings.Contains(jql, "!= Done") || !strings.Contains(jql, "sprint = 32") {
				t.Error(jql)
			}
			switch r.URL.Query().Get("startAt") {
			case "0":
				fmt.Fprint(w, `{"total":2,"issues":[{"key":"ATL-5"}]}`)
			case "1":
				fmt.Fprint(w, `{"total":2,"issues":[{"key":"ATL-4"}]}`)
			default:
				t.Error(r.URL)
				http.NotFound(w, r)
			}
		default:
			t.Error(r.URL)
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	c := Client{Client: tracker.Client{URL: srv.URL, HTTP: srv.Client()}}
	ctx := context.Background()
	cfg := c.BoardOrder(ctx, "12")
	if cfg.Rank != 102 || len(cfg.Columns) != 1 || len(cfg.Columns[0].StatusIDs) != 2 {
		t.Fatal(cfg)
	}
	rows, err := c.BoardIssues(ctx, 12, 32, false, "all", "", nil, false, "", "site", "Atlas")
	if err != nil || len(rows) != 2 || rows[0].Key != "ATL-5" || rows[1].Key != "ATL-4" {
		t.Fatal(rows, err)
	}
}
