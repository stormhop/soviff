package gitlab

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestSearchUsers(t *testing.T) {
	for _, tc := range []struct{ repo, query, path, term, active string }{
		{"org/api", "", "/api/v4/projects/org%2Fapi/users", "", ""},
		{"org/group/app", " @loba ", "/api/v4/projects/org%2Fgroup%2Fapp/users", "loba", ""},
		{"", "Иван Л. + dev&foo", "/api/v4/users", "Иван Л. + dev&foo", ""},
		{"", "@", "/api/v4/users", "", "true"},
	} {
		t.Run(tc.path+" "+tc.query, func(t *testing.T) {
			ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
				q := r.URL.Query()
				if r.Method != "GET" || r.URL.EscapedPath() != tc.path || q.Get("search") != tc.term || q.Get("active") != tc.active || q.Get("per_page") != "30" || q.Has("foo") {
					t.Error(r.Method, r.URL)
				}
				fmt.Fprint(w, `[{"username":"lobanov","name":"Ivan Lobanov","avatar_url":"/uploads/user/avatar/1/a.jpg","email":"private@example.test","id":123},{"name":"missing login"}]`)
			})
			data, err := SearchUsers(ctx, tc.repo, tc.query)
			if err != nil || len(data.Users) != 1 || data.Host != Host(ctx) || data.Users[0].Username != "lobanov" || data.Users[0].Name != "Ivan Lobanov" {
				t.Fatal(data, err)
			}
			result, _ := json.Marshal(data)
			if strings.Contains(string(result), "private") || !strings.Contains(string(result), `"avatarUrl":"/uploads/user/avatar/1/a.jpg"`) {
				t.Error(string(result))
			}
		})
	}
}

func TestUserSearchWithCLI(t *testing.T) {
	t.Setenv("GITLAB_HOST", "gitlab.example.test")
	dir := t.TempDir()
	testcli.Script(t, filepath.Join(dir, "glab"), `#!/bin/sh
[ "$*" = "api --hostname gitlab.example.test users?per_page=30&search=loba" ] || exit 7
printf '%s' '[{"username":"lobanov"}]'
`)
	testcli.PrependPath(t, dir)
	people, err := SearchUsers(context.Background(), "", "@loba")
	if err != nil || people.Host != "gitlab.example.test" || len(people.Users) != 1 || people.Users[0].Username != "lobanov" {
		t.Fatal(people, err)
	}
}

func TestUserSearchSkipsPublicDirectoryUntilTyping(t *testing.T) {
	ctx := tracker.WithHosted(context.Background(), tracker.HostedAccount{Provider: "GitLab", ID: "test", Host: "gitlab.com"})
	ctx, cancel := context.WithCancel(ctx)
	cancel()
	if data, err := SearchUsers(ctx, "", "  @"); err != nil || len(data.Users) > 0 {
		t.Fatal(data, err)
	}
	if _, err := SearchUsers(ctx, "", "loba"); err == nil {
		t.Fatal("ignored cancellation")
	}
}

func TestUserSearchDoesNotWidenProjectOnFailure(t *testing.T) {
	ctx := reviewServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v4/projects/org/app/users" {
			t.Error(r.URL)
		}
		http.Error(w, "Forbidden", http.StatusForbidden)
	})
	if _, err := SearchUsers(ctx, "org/app", "loba"); err == nil || !strings.Contains(err.Error(), "403") {
		t.Fatal(err)
	}
	if _, err := SearchUsers(ctx, "org/../app", "loba"); err == nil {
		t.Fatal("invalid repository")
	}
}
