package jira

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestBuildIssuesJQL(t *testing.T) {
	jql := buildIssuesJQL("ENG", "assigned", "ENG-42", []string{"In Progress", "In Review"}, true, "")
	for _, want := range []string{
		`project = "ENG"`,
		`assignee = currentUser() AND statusCategory != Done`,
		`status in ("In Progress", "In Review")`,
		`sprint in openSprints()`,
		`key = "ENG-42"`,
		`ORDER BY updated DESC`,
	} {
		if !strings.Contains(jql, want) {
			t.Fatalf("expected %q in JQL %q", want, jql)
		}
	}
}

func TestJiraWorkspaceCloudFlow(t *testing.T) {
	var seenMethods []string
	var lastPutPayload map[string]any
	var lastTransitionPayload map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenMethods = append(seenMethods, r.Method+" "+r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == "GET" && r.URL.Path == "/rest/api/3/project/search":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"values": []map[string]any{
					{"id": "10001", "key": "ENG", "name": "Engineering"},
				},
				"total":  1,
				"isLast": true,
			})
		case r.Method == "POST" && r.URL.Path == "/rest/api/3/search/jql":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"issues": []map[string]any{
					{
						"id":  "20001",
						"key": "ENG-12",
						"fields": map[string]any{
							"summary": "Fix rail scrolling",
							"description": map[string]any{
								"type": "doc",
								"content": []any{
									map[string]any{
										"type": "paragraph",
										"content": []any{
											map[string]any{"type": "text", "text": "Details here"},
										},
									},
								},
							},
							"project":   map[string]any{"id": "10001", "key": "ENG", "name": "Engineering"},
							"issuetype": map[string]any{"id": "1", "name": "Bug"},
							"status": map[string]any{
								"id":             "3",
								"name":           "In Progress",
								"statusCategory": map[string]any{"key": "indeterminate", "name": "In Progress"},
							},
							"priority": map[string]any{"id": "2", "name": "High"},
							"assignee": map[string]any{"accountId": "acc-1", "displayName": "Alice"},
							"labels":   []string{"frontend"},
							"updated":  "2026-12-06T20:00:00Z",
							"created":  "2026-12-05T10:00:00Z",
						},
					},
				},
			})
		case r.Method == "GET" && r.URL.Path == "/rest/api/3/issue/ENG-12/transitions":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"transitions": []map[string]any{
					{
						"id":   "31",
						"name": "Done",
						"to": map[string]any{
							"id":             "4",
							"name":           "Done",
							"statusCategory": map[string]any{"key": "done", "name": "Done"},
						},
					},
				},
			})
		case r.Method == "PUT" && r.URL.Path == "/rest/api/3/issue/ENG-12":
			_ = json.NewDecoder(r.Body).Decode(&lastPutPayload)
			w.WriteHeader(http.StatusNoContent)
		case r.Method == "PUT" && r.URL.Path == "/rest/api/3/issue/ENG-12/assignee":
			w.WriteHeader(http.StatusNoContent)
		case r.Method == "POST" && r.URL.Path == "/rest/api/3/issue/ENG-12/transitions":
			_ = json.NewDecoder(r.Body).Decode(&lastTransitionPayload)
			w.WriteHeader(http.StatusNoContent)
		case r.Method == "POST" && r.URL.Path == "/rest/api/3/issue/ENG-12/comment":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":      "c-1",
				"body":    map[string]any{"type": "doc", "content": []any{map[string]any{"type": "paragraph", "content": []any{map[string]any{"type": "text", "text": "Shipped"}}}}},
				"created": "2026-12-06T21:00:00Z",
				"author":  map[string]any{"accountId": "acc-1", "displayName": "Alice"},
			})
		case r.Method == "POST" && r.URL.Path == "/rest/api/3/issue":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": "20002", "key": "ENG-13"})
		default:
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := Client{
		Client:    tracker.Client{URL: srv.URL, Email: "a@b.c", Token: "tok", HTTP: srv.Client()},
		BrowseURL: "https://acme.atlassian.net",
		AuthType:  "cloud",
	}

	projects, err := c.ListProjects(context.Background(), "site-1", "acme.atlassian.net")
	if err != nil || len(projects) != 1 || projects[0].Key != "ENG" {
		t.Fatalf("ListProjects = %+v, err=%v", projects, err)
	}

	issues, _, err := c.ListIssuePage(context.Background(), "ENG", "all", "", nil, false, "", "site-1", "acme.atlassian.net", "")
	if err != nil || len(issues) != 1 {
		t.Fatalf("ListIssues = %+v, err=%v", issues, err)
	}
	if issues[0].Description != "Details here" || issues[0].Status.CategoryKey != "indeterminate" {
		t.Fatalf("unexpected mapped issue: %+v", issues[0])
	}

	transitions, err := c.ListTransitions(context.Background(), "ENG-12")
	if err != nil || len(transitions) != 1 || transitions[0].To.Name != "Done" {
		t.Fatalf("ListTransitions = %+v, err=%v", transitions, err)
	}

	newTitle := "Fix rail scrolling fast"
	newDesc := "Updated description"
	assignee := "acc-2"
	err = c.UpdateIssue(context.Background(), "ENG-12", IssueUpdate{
		Title:             &newTitle,
		Description:       &newDesc,
		AssigneeAccountID: &assignee,
		LabelOperations:   &LabelOperations{Add: []string{"urgent"}},
		TransitionID:      "31",
		TransitionComment: "Closing now",
	})
	if err != nil {
		t.Fatalf("UpdateIssue err = %v", err)
	}
	if lastPutPayload == nil || lastTransitionPayload == nil {
		t.Fatalf("expected PUT and transition POST payloads to be sent")
	}

	comment, err := c.AddIssueComment(context.Background(), "ENG-12", "Shipped")
	if err != nil || comment.ID != "c-1" || comment.Body != "Shipped" {
		t.Fatalf("AddIssueComment = %+v, err=%v", comment, err)
	}

	created, err := c.CreateIssueFull(context.Background(), CreateIssueArgs{
		ProjectID:   "10001",
		IssueTypeID: "1",
		Title:       "New task",
		Description: "Some body",
	})
	if err != nil || !created.OK || created.Key != "ENG-13" || created.URL != "https://acme.atlassian.net/browse/ENG-13" {
		t.Fatalf("CreateIssueFull = %+v, err=%v", created, err)
	}
}

func TestJiraIssuePages(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			StartAt       int
			NextPageToken string
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		switch {
		case r.URL.Path == "/rest/api/2/search" && body.StartAt == 0:
			fmt.Fprint(w, `{"issues":[{"key":"ATL-1"}],"total":2}`)
		case r.URL.Path == "/rest/api/3/search/jql" && body.NextPageToken == "":
			fmt.Fprint(w, `{"issues":[{"key":"ATL-1"}],"nextPageToken":"continue"}`)
		case body.StartAt == 1 || body.NextPageToken == "continue":
			fmt.Fprint(w, `{"issues":[{"key":"ATL-2"}],"total":2,"isLast":true}`)
		default:
			t.Error(body)
		}
	}))
	defer srv.Close()
	for _, auth := range []string{"cloud", "server"} {
		c := Client{Client: tracker.Client{URL: srv.URL, HTTP: srv.Client()}, AuthType: auth}
		cursor := ""
		for i := 1; i <= 2; i++ {
			issues, next, err := c.ListIssuePage(context.Background(), "", "all", "", nil, false, "", "site", "Jira", cursor)
			if err != nil || len(issues) != 1 || issues[0].Key != fmt.Sprintf("ATL-%d", i) || (next == "") != (i == 2) {
				t.Fatal(auth, issues, next, err)
			}
			cursor = next
		}
	}
}
