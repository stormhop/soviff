package github

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

type Item struct {
	Task
	Base     string
	Comments []CommentMessage
	More     bool
}

var ErrPullRequest = errors.New("This number is a pull request")

func ReadItemHeader(ctx context.Context, repo string, number int, pull bool) (Item, error) {
	resource := "issues"
	if pull {
		resource = "pulls"
	}
	data, err := Run(ctx, "", "api", fmt.Sprintf("repos/%s/%s/%d", repo, resource, number))
	if err != nil {
		return Item{}, err
	}
	var v struct {
		Title, Body, State string
		URL                string    `json:"html_url"`
		Updated            string    `json:"updated_at"`
		Created            string    `json:"created_at"`
		PR                 *struct{} `json:"pull_request"`
		User               struct{ Login string }
		Labels             []taskLabel
		Assignees          []struct{ Login string }
		Head, Base         struct{ Ref string }
	}
	if err = json.Unmarshal(data, &v); err != nil {
		return Item{}, err
	}
	if v.PR != nil {
		return Item{}, ErrPullRequest
	}
	item := Item{Task: Task{Repo: repo, Author: v.User.Login, Number: number, Title: v.Title, Body: v.Body, URL: v.URL, State: v.State, Updated: v.Updated, Created: v.Created, Branch: v.Head.Ref}, Base: v.Base.Ref}
	item.setLabels(v.Labels)
	for _, user := range v.Assignees {
		item.Assignees = append(item.Assignees, user.Login)
	}
	return item, nil
}

func ReadItem(ctx context.Context, repo string, number int, pull bool) (Item, error) {
	item, err := ReadItemHeader(ctx, repo, number, pull)
	if err != nil {
		return Item{}, err
	}
	data, err := Run(ctx, "", "api", fmt.Sprintf("repos/%s/issues/%d/comments?per_page=100", repo, number))
	if err != nil {
		return Item{}, err
	}
	var comments []struct {
		Body    string
		Created string `json:"created_at"`
		User    struct{ Login string }
	}
	if err = json.Unmarshal(data, &comments); err != nil {
		return Item{}, err
	}
	for _, c := range comments {
		item.Comments = append(item.Comments, CommentMessage{Author: c.User.Login, Body: c.Body, CreatedAt: c.Created})
	}
	item.More = len(comments) == 100
	return item, nil
}

func AddComment(ctx context.Context, repo string, number int, text string) (string, error) {
	data, err := Run(ctx, "", "api", "repos/"+repo+"/issues/"+strconv.Itoa(number)+"/comments", "-f", "body="+text)
	if err != nil {
		return "", err
	}
	var comment struct {
		URL string `json:"html_url"`
	}
	err = json.Unmarshal(data, &comment)
	return strings.TrimSpace(comment.URL), err
}
