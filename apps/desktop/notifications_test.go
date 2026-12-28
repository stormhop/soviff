package main

import (
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"net/url"
	"strings"
	"testing"
)

func TestNotificationTarget(t *testing.T) {
	if got := notificationRoute(store.Activity{ThreadID: "global+one"}); got != "#screen=projectless&thread=global%2Bone" {
		t.Fatal(got)
	}
	q, err := url.ParseQuery(strings.TrimPrefix(notificationRoute(store.Activity{WorkspaceID: "a&b", TabID: "chat:one"}), "#"))
	if err != nil || q.Get("ws") != "a&b" || q.Get("tab") != "chat:one" {
		t.Fatal(q, err)
	}
}

func TestServiceNotificationUsesInboxEventInsteadOfRoute(t *testing.T) {
	row := store.Activity{ID: "jira:one", Service: "Jira", Context: "APP", Item: "APP-7", Title: "Fix search", Actor: "Ann", Body: "In review → Done"}
	options := notificationOptions(row)
	if options.Title != "Jira APP-7 · Ann" || options.Body != "Fix search\nIn review → Done" || options.Data["activity"] != row.ID || options.Data["route"] != nil {
		t.Fatal(options)
	}
	row.Service, row.Context, row.Item = "GitHub", "team/app", "#9"
	if got := notificationOptions(row).Title; got != "GitHub team/app #9 · Ann" {
		t.Fatal(got)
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
