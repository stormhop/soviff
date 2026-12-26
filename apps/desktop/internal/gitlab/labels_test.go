package gitlab

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const labelsMRPath = "/api/v4/projects/org/repo/merge_requests/12"

func labelServer(t *testing.T, handler http.HandlerFunc) (context.Context, string) {
	t.Helper()
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("PRIVATE-TOKEN") != "label-fixture" {
			t.Errorf("missing token for %s", r.URL)
		}
		handler(w, r)
	}))
	t.Cleanup(server.Close)
	host := strings.TrimPrefix(server.URL, "https://")
	account := tracker.HostedAccount{ID: "label-fixture", Provider: "GitLab", Host: host, Token: "label-fixture", HTTP: server.Client()}
	return tracker.WithHosted(context.Background(), account), host
}

func labelMRJSON(w http.ResponseWriter, host string, labels []string) {
	_ = json.NewEncoder(w).Encode(map[string]any{
		"iid": 12, "state": "opened", "sha": strings.Repeat("a", 40),
		"web_url":           "https://" + host + "/org/repo/-/merge_requests/12",
		"source_project_id": 7, "target_project_id": 7, "labels": labels,
	})
}

func TestMergeRequestLabelsPagesProjectAndAncestorLabels(t *testing.T) {
	ctx, host := labelServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case labelsMRPath:
			fmt.Fprintf(w, `{"iid":12,"state":"opened","sha":%q,"web_url":"https://%s/org/repo/-/merge_requests/12","source_project_id":7,"target_project_id":7}`, strings.Repeat("a", 40), r.Host)
		case "/api/v4/projects/org/other/merge_requests/12":
			fmt.Fprintf(w, `{"iid":12,"state":"opened","sha":%q,"web_url":"https://%s/org/repo/-/merge_requests/12","source_project_id":7,"target_project_id":7}`, strings.Repeat("a", 40), r.Host)
		case "/api/v4/projects/org/repo/labels":
			if r.URL.Query().Get("include_ancestor_groups") != "true" || r.URL.Query().Get("per_page") != "100" ||
				r.URL.Query().Get("page") != "2" || r.URL.Query().Get("search") != "back" {
				t.Errorf("incorrect labels query: %s", r.URL)
			}
			fmt.Fprint(w, `[{"name":"backend","color":"#3f7de1","description":"Group label"}]`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	})
	page, err := MergeRequestLabels(ctx, "org/repo", 12, 2, "back", host)
	if err != nil || len(page.Labels) != 1 || page.Labels[0].Name != "backend" ||
		page.Labels[0].Color != "3f7de1" || page.Labels[0].Description == nil || *page.Labels[0].Description != "Group label" || page.HasMore {
		t.Fatalf("labels page %+v error %v", page, err)
	}
	if _, err := MergeRequestLabels(ctx, "org/other", 12, 1, "", host); err == nil {
		t.Fatal("accepted a different project MR")
	}
}

func TestUpdateMergeRequestLabelsUsesDeltasAndReturnsAllLabels(t *testing.T) {
	var puts atomic.Int32
	ctx, host := labelServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET " + labelsMRPath:
			labelMRJSON(w, r.Host, []string{"keep", "remove"})
		case "GET /api/v4/projects/org/repo/labels":
			if r.URL.Query().Get("search") != "add" || r.URL.Query().Get("include_ancestor_groups") != "true" {
				t.Errorf("incorrect existence lookup: %s", r.URL)
			}
			if r.URL.Query().Get("page") == "1" {
				labels := make([]map[string]string, 100)
				for i := range labels {
					labels[i] = map[string]string{"name": fmt.Sprintf("add-%03d", i), "color": "#123456"}
				}
				_ = json.NewEncoder(w).Encode(labels)
			} else if r.URL.Query().Get("page") == "2" {
				fmt.Fprint(w, `[{"name":"add","color":"#123456"}]`)
			} else {
				t.Errorf("did not paginate exact-name search: %s", r.URL)
			}
		case "PUT " + labelsMRPath:
			put := puts.Add(1)
			var body map[string]string
			if json.NewDecoder(r.Body).Decode(&body) != nil {
				t.Errorf("could not decode update: %#v", body)
			}
			if put == 1 && (len(body) != 2 || body["add_labels"] != "add" || body["remove_labels"] != "remove") {
				t.Errorf("update replaced labels instead of applying deltas: %#v", body)
			}
			if put == 1 {
				labelMRJSON(w, r.Host, []string{"keep", "add"})
			} else if put == 2 && len(body) == 1 && body["remove_labels"] == "keep,add" {
				labelMRJSON(w, r.Host, []string{})
			} else {
				t.Errorf("unexpected label delta: %#v", body)
			}
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	})
	names, err := UpdateMergeRequestLabels(ctx, "org/repo", 12, LabelChanges{Add: []string{"add"}, Remove: []string{"remove"}}, host)
	if err != nil || puts.Load() != 1 || strings.Join(names, ",") != "keep,add" {
		t.Fatalf("labels=%v puts=%d error=%v", names, puts.Load(), err)
	}
	names, err = UpdateMergeRequestLabels(ctx, "org/repo", 12, LabelChanges{Remove: []string{"keep", "add"}}, host)
	if err != nil || puts.Load() != 2 || names == nil || len(names) != 0 {
		t.Fatalf("empty final labels=%v puts=%d error=%v", names, puts.Load(), err)
	}
}

func TestUpdateMergeRequestLabelsRefusesMissingAndConflictingNames(t *testing.T) {
	var puts atomic.Int32
	ctx, host := labelServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET " + labelsMRPath:
			labelMRJSON(w, r.Host, []string{"keep"})
		case "GET /api/v4/projects/org/repo/labels":
			fmt.Fprint(w, "[]")
		case "PUT " + labelsMRPath:
			puts.Add(1)
			t.Error("unexpected label mutation")
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
		}
	})
	if _, err := UpdateMergeRequestLabels(ctx, "org/repo", 12, LabelChanges{Add: []string{"missing"}}, host); err == nil {
		t.Fatal("accepted creation of a new label")
	}
	if _, err := UpdateMergeRequestLabels(ctx, "org/repo", 12, LabelChanges{Add: []string{"same"}, Remove: []string{"same"}}, host); err == nil {
		t.Fatal("accepted conflicting operations")
	}
	if puts.Load() != 0 {
		t.Fatalf("unexpected writes: %d", puts.Load())
	}
}

func TestMergeRequestLabelsGLabUsesProjectLabelEndpointAndSingleDeltaPut(t *testing.T) {
	t.Setenv("GITLAB_HOST", "gitlab.example.test")
	dir := t.TempDir()
	log := filepath.Join(dir, "calls")
	t.Setenv("LABEL_CALLS", log)
	script := `#!/bin/sh
printf '%s\n' "$*" >> "$LABEL_CALLS"
case "$*" in
  *"projects/org%2Frepo/merge_requests/12"*)
    case "$*" in
      *"-X PUT"*) printf '{"iid":12,"labels":["keep","add"]}';;
      *) printf '{"iid":12,"state":"opened","sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","source_project_id":7,"target_project_id":7,"web_url":"https://gitlab.example.test/org/repo/-/merge_requests/12","labels":["keep","remove"]}';;
    esac;;
  *"projects/org%2Frepo/labels"*) printf '[{"name":"add","color":"#123456"}]';;
  *) echo "unexpected fake glab call: $*" >&2; exit 5;;
esac
`
	testcli.Script(t, filepath.Join(dir, "glab"), script)
	testcli.PrependPath(t, dir)
	ctx := context.Background()
	names, err := UpdateMergeRequestLabels(ctx, "org/repo", 12, LabelChanges{Add: []string{"add"}, Remove: []string{"remove"}}, "gitlab.example.test")
	if err != nil || strings.Join(names, ",") != "keep,add" {
		t.Fatalf("CLI label update returned %v error %v", names, err)
	}
	calls, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	text := string(calls)
	if strings.Count(text, "-X PUT") != 1 || !strings.Contains(text, "--hostname gitlab.example.test") ||
		!strings.Contains(text, "-f add_labels=add") || !strings.Contains(text, "-f remove_labels=remove") {
		t.Fatalf("unexpected CLI calls: %s", text)
	}
}

func TestUpdateMergeRequestLabelsStopsOnRepeatedPages(t *testing.T) {
	var calls atomic.Int32
	ctx, host := labelServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET " + labelsMRPath:
			labelMRJSON(w, r.Host, []string{"keep"})
		case "GET /api/v4/projects/org/repo/labels":
			if calls.Add(1) > 2 {
				http.Error(w, "too many requests", 500)
				return
			}
			page := make([]string, LabelsPageSize)
			for i := range page {
				page[i] = fmt.Sprintf("a-%d", i)
			}
			_ = json.NewEncoder(w).Encode(page)
		default:
			t.Errorf("unexpected label write %s %s", r.Method, r.URL)
		}
	})
	if _, err := UpdateMergeRequestLabels(ctx, "org/repo", 12, LabelChanges{Add: []string{"a"}}, host); err == nil || !strings.Contains(err.Error(), "repeated") || calls.Load() != 2 {
		t.Fatal(calls.Load(), err)
	}
}

func TestUpdateMergeRequestLabelsRejectsIncompleteResult(t *testing.T) {
	var calls atomic.Int32
	ctx, host := labelServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET " + labelsMRPath:
			labelMRJSON(w, r.Host, []string{"old"})
		case "PUT " + labelsMRPath:
			calls.Add(1)
			fmt.Fprint(w, `{"iid":12,"labels":null}`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
		}
	})
	if _, err := UpdateMergeRequestLabels(ctx, "org/repo", 12, LabelChanges{Remove: []string{"old"}}, host); err == nil || calls.Load() != 1 {
		t.Fatal(calls.Load(), err)
	}
}
