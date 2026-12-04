package linear

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/stormhop/hunklo/apps/desktop/internal/github"
	"github.com/stormhop/hunklo/apps/desktop/internal/tracker"
	"strings"
)

type Client struct{ tracker.Client }

func (c Client) query(ctx context.Context, q string, vars any, out any) error {
	var res struct {
		Data   json.RawMessage
		Errors []struct{ Message string }
	}
	if err := c.Request(ctx, "POST", "", map[string]any{"query": q, "variables": vars}, &res); err != nil {
		return err
	}
	if len(res.Errors) > 0 {
		return errors.New(res.Errors[0].Message)
	}
	return json.Unmarshal(res.Data, out)
}

const fields = `id identifier number title url branchName updatedAt description state{name} assignee{name} labels{nodes{name}}`

type issue struct {
	Identifier, Title, URL, BranchName, UpdatedAt, Description string
	Number                                                     int
	State, Assignee                                            struct{ Name string }
	Labels                                                     struct{ Nodes []struct{ Name string } }
}

func (c Client) Tasks(ctx context.Context, query string, page int) ([]github.Task, error) {
	vars := map[string]any{"first": 100}
	filter := ""
	args := ""
	field := "issues"
	if query != "" {
		field = "searchIssues"
		vars["term"] = query
		filter = ",$term:String!"
		args = ",term:$term"
	}
	type pageData struct {
		Nodes    []issue
		PageInfo struct {
			HasNextPage bool
			EndCursor   string
		}
	}
	var res struct {
		Items      pageData
		CustomView struct{ Items pageData }
	}
	view := strings.HasPrefix(query, "view:")
	selection := "{nodes{" + fields + "}pageInfo{hasNextPage endCursor}}"
	doc := "query($first:Int!,$after:String" + filter + "){items:" + field + "(first:$first,after:$after" + args + ")" + selection + "}"
	if view {
		vars["term"] = strings.TrimPrefix(query, "view:")
		doc = "query($first:Int!,$after:String,$term:String!){customView(id:$term){items:issues(first:$first,after:$after)" + selection + "}}"
	}
	for i := 1; i <= page; i++ {
		err := c.query(ctx, doc, vars, &res)
		if view {
			res.Items = res.CustomView.Items
		}
		if err != nil {
			return nil, err
		}
		if i < page && !res.Items.PageInfo.HasNextPage {
			return []github.Task{}, nil
		}
		vars["after"] = res.Items.PageInfo.EndCursor
	}
	rows := []github.Task{}
	for _, v := range res.Items.Nodes {
		t := github.Task{ID: v.Identifier, Provider: "Linear", Title: v.Title, URL: v.URL, Branch: v.BranchName, Body: v.Description, Updated: v.UpdatedAt, Kind: "Issue", State: v.State.Name}
		if v.Assignee.Name != "" {
			t.Assignees = []string{v.Assignee.Name}
		}
		for _, l := range v.Labels.Nodes {
			t.Labels = append(t.Labels, l.Name)
		}
		rows = append(rows, t)
	}
	return rows, nil
}
func (c Client) Create(ctx context.Context, fields map[string]any) (string, error) {
	var res struct {
		IssueCreate struct {
			Success bool
			Issue   struct{ URL string }
		}
	}
	err := c.query(ctx, `mutation($input:IssueCreateInput!){issueCreate(input:$input){success issue{url}}}`, map[string]any{"input": fields}, &res)
	if err == nil && !res.IssueCreate.Success {
		err = errors.New("Linear did not create an issue")
	}
	return res.IssueCreate.Issue.URL, err
}
func (c Client) Comments(ctx context.Context, id string) (any, error) {
	var res struct {
		Issue struct {
			Comments struct {
				Nodes []struct {
					Body string `json:"body"`
					User struct {
						Login string `json:"login"`
					} `json:"user"`
				}
			}
		}
	}
	err := c.query(ctx, `query($id:String!){issue(id:$id){comments(first:100){nodes{body user{login:name}}}}}`, map[string]string{"id": id}, &res)
	return res.Issue.Comments.Nodes, err
}
func (c Client) Options(ctx context.Context) (any, error) {
	var res map[string]any
	err := c.query(ctx, `{teams(first:100){nodes{id name}} projects(first:100){nodes{id name}} users(first:100){nodes{id name}} workflowStates(first:100){nodes{id name team{id}}} customViews(first:100){nodes{id name}}}`, nil, &res)
	return res, err
}

func (c Client) Scope(ctx context.Context) (string, error) {
	var res struct {
		Viewer struct {
			Name         string
			Organization struct{ Name string }
		}
	}
	err := c.query(ctx, "{viewer{name organization{name}}}", nil, &res)
	return res.Viewer.Name + " · " + res.Viewer.Organization.Name, err
}
