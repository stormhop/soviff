package api

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestReviewFromPreviousAccountIsDropped(t *testing.T) {
	secrets := useSecrets(t, nil)
	started := make(chan struct{})
	gate := make(chan struct{})
	release := sync.OnceFunc(func() { close(gate) })
	signal := sync.OnceFunc(func() { close(started) })
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		signal()
		select {
		case <-gate:
		case <-time.After(5 * time.Second):
		}
		fmt.Fprint(w, `{"data":{"repository":{"b0":{"nodes":[{"number":37,"state":"OPEN","title":"Review","url":"https://example.test/a/demo/pull/37","headRefName":"main"}]}}}}`)
	}))
	defer server.Close()
	defer release()
	integrationHTTPClient = server.Client()
	host := strings.TrimPrefix(server.URL, "https://")
	raw, _ := json.Marshal(hostedAccounts{Accounts: []tracker.HostedAccount{
		{ID: "old", Provider: "GitHub", Login: "me", Host: host, Token: "sample"},
		{ID: "next", Provider: "GitHub", Login: "other", Host: host, Token: "sample-next"},
	}})
	if err := secrets.Save(t.Context(), hostedService, "Soviff", string(raw)); err != nil {
		t.Fatal(err)
	}
	h, p := stageFourFixture(t)
	a := &API{Harness: h, Store: h.store}
	run(t, p.Path, "remote", "add", "origin", server.URL+"/a/demo.git")
	cfg, err := a.GetSettings()
	if err != nil {
		t.Fatal(err)
	}
	space := cfg.Spaces[0]
	space.Accounts = map[string]string{"GitHub": "old"}
	saveSpaces(t, a, space)
	ws, err := h.workspaceList(p.ID)
	if err != nil || len(ws) == 0 {
		t.Fatal(err)
	}
	w := ws[0]
	if err := h.db.SetWorkspaceReview(w, &model.HostedReview{Provider: "GitHub", Number: 33}, ""); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := a.hostedRoute(t.Context(), "hosted/reviews", Request{ProjectID: p.ID, IDs: []string{w.ID}})
		done <- err
	}()
	select {
	case <-started:
	case err := <-done:
		t.Fatalf("missing request: %v", err)
	case <-time.After(3 * time.Second):
		t.Fatal("missing request")
	}
	space.Accounts = map[string]string{"GitHub": "next"}
	saveSpaces(t, a, space)
	read := func() *model.HostedReview {
		updated, err := h.db.Workspace(w.ID)
		if err != nil {
			t.Fatal(err)
		}
		return updated.Review
	}
	if read() != nil {
		t.Fatal("stored review was not cleared")
	}
	release()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if read() != nil {
		t.Error("previous account repopulated cached review")
	}
}

func TestSpaceChangeIsAtomic(t *testing.T) {
	for _, scenario := range []string{"move", "change"} {
		t.Run(scenario, func(t *testing.T) {
			h, p := stageFourFixture(t)
			a := &API{Harness: h, Store: h.store}
			cfg, err := a.GetSettings()
			if err != nil {
				t.Fatal(err)
			}
			first := cfg.Spaces[0]
			first.Accounts = map[string]string{"GitLab": "initial"}
			next := model.Space{ID: "other", Name: "Other", Accounts: map[string]string{"GitLab": "second"}}
			saveSpaces(t, a, first, next)
			ws, err := h.db.Workspaces(p.ID)
			if err != nil || len(ws) == 0 {
				t.Fatal(err)
			}
			w := ws[0]
			if err = h.db.SetWorkspaceReview(w, &model.HostedReview{Provider: "GitLab", Number: 11}, ""); err != nil {
				t.Fatal(err)
			}
			db, err := sql.Open("sqlite", filepath.Join(h.store.Dir, "soviff.db"))
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			if _, err = db.Exec("CREATE TRIGGER stop_review BEFORE UPDATE OF data ON workspaces BEGIN SELECT RAISE(FAIL,'review write unavailable'); END;"); err != nil {
				t.Fatal(err)
			}
			apply := func() error {
				if scenario == "move" {
					_, e := a.workspaceRoute("project/update", Request{ID: p.ID, Patch: json.RawMessage(`{"spaceId":"other"}`)})
					return e
				}
				first.Accounts = map[string]string{"GitLab": "second"}
				data, _ := json.Marshal(jsonMap{"spaces": []model.Space{first, next}})
				_, e := a.SetSettings(data)
				return e
			}
			err = apply()
			if err == nil || !strings.Contains(err.Error(), "review write unavailable") {
				t.Fatal("did not reach cleanup", err)
			}
			project, err := h.db.Project(p.ID)
			if err != nil {
				t.Fatal(err)
			}
			current, err := a.GetSettings()
			if err != nil {
				t.Fatal(err)
			}
			if project.SpaceID != cfg.Spaces[0].ID || current.Spaces[0].Accounts["GitLab"] != "initial" {
				t.Fatal("a failed change was partly saved", project.SpaceID, current.Spaces[0].Accounts)
			}
			if _, err = db.Exec("DROP TRIGGER stop_review"); err != nil {
				t.Fatal(err)
			}
			if err = apply(); err != nil {
				t.Fatal(err)
			}
			row, err := h.db.Workspace(w.ID)
			if err != nil {
				t.Fatal(err)
			}
			if row.Review != nil {
				t.Error("repeat did not clear the old review")
			}
		})
	}
}
