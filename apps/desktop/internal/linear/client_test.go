package linear

import (
	"context"
	"encoding/json"
	"github.com/stormhop/hunklo/apps/desktop/internal/tracker"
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
		if r.Header.Get("Authorization") != "fixture" {
			t.Error("missing token")
		}
		w.Write(data)
	}))
	defer srv.Close()
	rows, e := (Client{tracker.Client{URL: srv.URL, Token: "fixture"}}).Tasks(context.Background(), "search", 1)
	if e != nil || len(rows) != 1 || rows[0].Branch != "dev/eng-7" {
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
			Variables struct {
				Input struct{ Title, TeamID string }
			}
		}
		if json.NewDecoder(r.Body).Decode(&request) != nil || request.Variables.Input.TeamID != "team" || request.Variables.Input.Title != "Scope" {
			t.Error("incorrect mutation variables")
		}
		w.Write(data)
	}))
	defer srv.Close()
	url, e := (Client{tracker.Client{URL: srv.URL, Token: "fixture"}}).Create(context.Background(), map[string]any{"title": "Scope", "teamId": "team"})
	if e != nil || !strings.HasSuffix(url, "ENG-8") {
		t.Fatal(url, e)
	}
}
