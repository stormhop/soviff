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
