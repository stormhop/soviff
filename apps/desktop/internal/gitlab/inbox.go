package gitlab

import (
	"context"
	"encoding/json"
	"net/url"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
)

func Run(ctx context.Context, args ...string) ([]byte, error) { return run(ctx, "", args...) }

func Inbox(ctx context.Context, repo, scope, search string, page int, issues bool, filter github.IssueFilter) ([]github.Task, error) {
	resource, kind, prefix := "merge_requests", "MR", "!"
	if issues {
		resource, kind, prefix = "issues", "Issue", "#"
	}
	path := resource
	if repo != "" {
		path = endpoint(repo) + path
	}
	state := filter.State
	if state == "open" {
		state = "opened"
	}
	q := url.Values{"scope": {"all"}, "state": {state}, "order_by": {"updated_at"}, "per_page": {"30"}, "page": {strconv.Itoa(page)}}
	if filter.Assignee != "" {
		q.Set("assignee_username", filter.Assignee)
	}
	if filter.Label != "" {
		q.Set("labels", filter.Label)
	}
	if search != "" {
		q.Set("search", search)
	}
	switch scope {
	case "assigned":
		q.Set("scope", "assigned_to_me")
	case "author":
		q.Set("scope", "created_by_me")
	case "review":
		data, err := Run(ctx, "api", "user")
		if err != nil {
			return nil, err
		}
		var u struct{ ID int }
		if err = json.Unmarshal(data, &u); err != nil {
			return nil, err
		}
		q.Set("reviewer_id", strconv.Itoa(u.ID))
	}
	raw, err := Run(ctx, "api", path+"?"+q.Encode())
	if err != nil {
		return nil, err
	}
	var items []struct {
		item
		Author     struct{ Username string }
		References struct{ Full string }
	}
	if err = json.Unmarshal(raw, &items); err != nil {
		return nil, err
	}
	rows := []github.Task{}
	for _, v := range items {
		name, _, ok := strings.Cut(v.References.Full, prefix)
		if !ok {
			u, e := url.Parse(v.URL)
			if e != nil {
				return nil, e
			}
			name, _, _ = strings.Cut(strings.TrimPrefix(u.Path, "/"), "/-/"+resource+"/")
		}
		t := github.Task{Provider: "GitLab", Repo: name, Author: v.Author.Username, Number: v.IID, ID: prefix + strconv.Itoa(v.IID), Title: v.Title, URL: v.URL, Body: v.Description, State: v.State, Updated: v.Updated, Kind: kind, Branch: v.Branch, Labels: v.Labels}
		if v.Draft {
			t.State = "Draft"
		}
		for _, a := range v.Assignees {
			t.Assignees = append(t.Assignees, a.Username)
		}
		if v.Pipeline != nil {
			t.Checks = v.Pipeline.Status
		}
		rows = append(rows, t)
	}
	return rows, nil
}
