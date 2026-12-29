package gitlab

import (
	"context"
	"encoding/json"
	"strconv"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
)

func itemPath(repo string, number int, merge bool) string {
	resource := "issues/"
	if merge {
		resource = "merge_requests/"
	}
	return endpoint(repo) + resource + strconv.Itoa(number)
}

func ReadItemHeader(ctx context.Context, repo string, number int, merge bool) (github.Item, error) {
	path := itemPath(repo, number, merge)
	data, err := Run(ctx, "api", path)
	if err != nil {
		return github.Item{}, err
	}
	var v struct {
		item
		Created string `json:"created_at"`
		Author  struct{ Username string }
		Target  string `json:"target_branch"`
	}
	if err = json.Unmarshal(data, &v); err != nil {
		return github.Item{}, err
	}
	out := github.Item{Task: github.Task{Repo: repo, Author: v.Author.Username, Number: number, Title: v.Title, Body: v.Description, URL: v.URL, State: v.State, Updated: v.Updated, Created: v.Created, Branch: v.Branch, Labels: v.Labels}, Base: v.Target}
	for _, user := range v.Assignees {
		out.Assignees = append(out.Assignees, user.Username)
	}
	return out, nil
}

func ReadItem(ctx context.Context, repo string, number int, merge bool) (github.Item, error) {
	out, err := ReadItemHeader(ctx, repo, number, merge)
	if err != nil {
		return github.Item{}, err
	}
	path := itemPath(repo, number, merge)
	data, err := Run(ctx, "api", path+"/notes?sort=asc&per_page=100")
	if err != nil {
		return github.Item{}, err
	}
	var notes []discussionNote
	if err = json.Unmarshal(data, &notes); err != nil {
		return github.Item{}, err
	}
	for _, note := range notes {
		if !note.System && !note.Resolvable {
			out.Comments = append(out.Comments, github.CommentMessage{Author: note.Author.Username, Body: note.Body, CreatedAt: note.CreatedAt})
		}
	}
	out.More = len(notes) == 100
	return out, nil
}

func AddComment(ctx context.Context, repo string, number int, merge bool, text string) (string, error) {
	data, err := Run(ctx, "api", "-X", "POST", itemPath(repo, number, merge)+"/notes", "-f", "body="+text)
	if err != nil {
		return "", err
	}
	var note struct{ ID int }
	err = json.Unmarshal(data, &note)
	return strconv.Itoa(note.ID), err
}
