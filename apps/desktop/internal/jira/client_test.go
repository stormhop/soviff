package jira

import (
	"context"
	"encoding/json"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestSearch(t *testing.T) {
	data, e := os.ReadFile("testdata/search.json")
	if e != nil {
		t.Fatal(e)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, token, ok := r.BasicAuth()
		if !ok || user != "test" || token != "fixture" || r.URL.Path != "/rest/api/3/search/jql" {
			t.Error("incorrect request")
		}
		w.Write(data)
	}))
	defer srv.Close()
	rows, e := (Client{Client: tracker.Client{URL: srv.URL, Email: "test", Token: "fixture"}}).Tasks(context.Background(), "search", 1)
	if e != nil || len(rows) != 1 || rows[0].Body != "Details\n" {
		t.Fatal(rows, e)
	}
}
func TestCreate(t *testing.T) {
	data, e := os.ReadFile("testdata/create.json")
	if e != nil {
		t.Fatal(e)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Fields struct {
				Summary string
				Project struct{ ID string }
			}
		}
		if r.URL.Path != "/rest/api/3/issue" || json.NewDecoder(r.Body).Decode(&request) != nil || request.Fields.Project.ID != "100" || request.Fields.Summary != "Scope" {
			t.Error("incorrect issue fields")
		}
		w.Write(data)
	}))
	defer srv.Close()
	url, e := (Client{Client: tracker.Client{URL: srv.URL, Email: "test", Token: "fixture"}}).Create(context.Background(), map[string]any{"summary": "Scope", "project": map[string]string{"id": "100"}})
	if e != nil || !strings.HasSuffix(url, "/browse/DEV-8") {
		t.Fatal(url, e)
	}
}
