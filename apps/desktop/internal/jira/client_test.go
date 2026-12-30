package jira

import (
	"context"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"net/http"
	"net/http/httptest"
	"os"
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
