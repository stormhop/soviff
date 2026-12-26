package main

import (
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"net/url"
	"strings"
	"testing"
)

func TestNotificationTarget(t *testing.T) {
	q, err := url.ParseQuery(strings.TrimPrefix(notificationRoute(store.Activity{WorkspaceID: "a&b", TabID: "chat:one"}), "#"))
	if err != nil || q.Get("ws") != "a&b" || q.Get("tab") != "chat:one" {
		t.Fatal(q, err)
	}
}

func TestTasksRouteKeepsTheRequestedSource(t *testing.T) {
	for _, test := range []struct{ provider, view, expected string }{
		{"Jira", "", "#screen=tasks&source=Jira"},
		{"GitLab", "", "#screen=tasks&source=GitLab"},
		{"GitLab", "issues", "#screen=tasks&source=GitLab&view=issues"},
		{"GitHub", "issues", "#screen=tasks&source=GitHub"},
		{"other", "issues", "#screen=tasks"},
	} {
		if got := tasksRoute(test.provider, test.view); got != test.expected {
			t.Errorf("%s %s: %q, want %q", test.provider, test.view, got, test.expected)
		}
	}
}
