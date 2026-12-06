package jira

import (
	"context"
	"errors"
	"github.com/stormhop/hunklo/apps/desktop/internal/github"
	"github.com/stormhop/hunklo/apps/desktop/internal/tracker"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

type Client struct {
	tracker.Client
	BrowseURL string
	AuthType  string
}

func (c Client) apiPrefix() string {
	if c.AuthType == "server" {
		return "/rest/api/2"
	}
	return "/rest/api/3"
}

func (c Client) browseBase() string {
	if c.BrowseURL != "" {
		return strings.TrimRight(c.BrowseURL, "/")
	}
	return strings.TrimRight(c.URL, "/")
}

type Document struct {
	Type, Text string
	Content    []Document
}

func (d Document) String() string {
	if d.Text != "" {
		return d.Text
	}
	var text strings.Builder
	for _, node := range d.Content {
		text.WriteString(node.String())
		if node.Type == "paragraph" {
			text.WriteByte('\n')
		}
	}
	return text.String()
}
func (c Client) Tasks(ctx context.Context, query string, page int) ([]github.Task, error) {
	jql := `created >= "1970-01-01" order by updated DESC`
	if strings.HasPrefix(query, "jql:") {
		jql = strings.TrimPrefix(query, "jql:")
	} else if query != "" {
		jql = "text ~ " + strconv.Quote(query) + " order by updated DESC"
	}
	if c.AuthType == "server" {
		return c.tasksServer(ctx, jql, page)
	}
	body := map[string]any{"jql": jql, "maxResults": 100, "fields": []string{"summary", "description", "updated", "status", "assignee", "labels", "issuetype"}}
	var res struct {
		NextPageToken string
		Issues        []struct {
			Key    string
			Fields struct {
				Summary, Updated  string
				Description       Document
				Labels            []string
				Status, IssueType struct{ Name string }
				Assignee          struct{ DisplayName string }
			}
		}
	}
	for i := 1; i <= page; i++ {
		res.NextPageToken = ""
		if err := c.Request(ctx, "POST", "/rest/api/3/search/jql", body, &res); err != nil {
			return nil, err
		}
		if i < page && res.NextPageToken == "" {
			return []github.Task{}, nil
		}
		body["nextPageToken"] = res.NextPageToken
	}
	rows := []github.Task{}
	for _, v := range res.Issues {
		f := v.Fields
		t := github.Task{ID: v.Key, Title: f.Summary, URL: c.browseBase() + "/browse/" + url.PathEscape(v.Key), Provider: "Jira", Kind: f.IssueType.Name, State: f.Status.Name, Labels: f.Labels, Updated: f.Updated, Body: f.Description.String()}
		if f.Assignee.DisplayName != "" {
			t.Assignees = []string{f.Assignee.DisplayName}
		}
		rows = append(rows, t)
	}
	return rows, nil
}

func (c Client) tasksServer(ctx context.Context, jql string, page int) ([]github.Task, error) {
	startAt := max(0, page-1) * 100
	body := map[string]any{
		"jql":        jql,
		"startAt":    startAt,
		"maxResults": 100,
		"fields":     []string{"summary", "description", "updated", "status", "assignee", "labels", "issuetype"},
	}
	var res struct {
		Issues []struct {
			Key    string
			Fields struct {
				Summary, Updated  string
				Description       string
				Labels            []string
				Status, IssueType struct{ Name string }
				Assignee          struct{ DisplayName string }
			}
		}
	}
	if err := c.Request(ctx, "POST", "/rest/api/2/search", body, &res); err != nil {
		return nil, err
	}
	rows := []github.Task{}
	for _, v := range res.Issues {
		f := v.Fields
		t := github.Task{ID: v.Key, Title: f.Summary, URL: c.browseBase() + "/browse/" + url.PathEscape(v.Key), Provider: "Jira", Kind: f.IssueType.Name, State: f.Status.Name, Labels: f.Labels, Updated: f.Updated, Body: f.Description}
		if f.Assignee.DisplayName != "" {
			t.Assignees = []string{f.Assignee.DisplayName}
		}
		rows = append(rows, t)
	}
	return rows, nil
}
func (c Client) Create(ctx context.Context, fields map[string]any) (string, error) {
	var res struct{ Key string }
	err := c.Request(ctx, "POST", c.apiPrefix()+"/issue", map[string]any{"fields": fields}, &res)
	return c.browseBase() + "/browse/" + url.PathEscape(res.Key), err
}
func (c Client) Comments(ctx context.Context, id string) (any, error) {
	if c.AuthType == "server" {
		var res struct {
			Comments []struct {
				Body   string
				Author struct{ DisplayName string }
			}
		}
		err := c.Request(ctx, "GET", "/rest/api/2/issue/"+url.PathEscape(id)+"/comment", nil, &res)
		rows := []any{}
		for _, v := range res.Comments {
			rows = append(rows, map[string]any{"body": v.Body, "user": map[string]string{"login": v.Author.DisplayName}})
		}
		return rows, err
	}
	var res struct {
		Comments []struct {
			Body   Document
			Author struct{ DisplayName string }
		}
	}
	err := c.Request(ctx, "GET", "/rest/api/3/issue/"+url.PathEscape(id)+"/comment", nil, &res)
	rows := []any{}
	for _, v := range res.Comments {
		rows = append(rows, map[string]any{"body": v.Body.String(), "user": map[string]string{"login": v.Author.DisplayName}})
	}
	return rows, err
}

var validID = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

func (c Client) Options(ctx context.Context, project, issueType string) (any, error) {
	prefix := c.apiPrefix()
	path := prefix + "/project/search"
	if c.AuthType == "server" {
		path = prefix + "/project"
	}
	if project == "filters" {
		path = prefix + "/filter/favourite"
	} else if project != "" {
		if !validID.MatchString(project) {
			return nil, errors.New("Invalid project")
		}
		path = prefix + "/issue/createmeta/" + project + "/issuetypes"
		if issueType != "" {
			if !validID.MatchString(issueType) {
				return nil, errors.New("Invalid issue type")
			}
			path += "/" + issueType
		}
	}
	if project == "filters" {
		var res []tracker.Option
		err := c.Request(ctx, "GET", path, nil, &res)
		return res, err
	}
	if c.AuthType == "server" && project == "" {
		var res []map[string]any
		err := c.Request(ctx, "GET", path, nil, &res)
		return map[string]any{"values": res}, err
	}
	rows := []map[string]any{}
	for start := 0; ; {
		var res struct {
			Values, IssueTypes, Fields []map[string]any
			Total                      int
			IsLast                     bool
		}
		err := c.Request(ctx, "GET", path+"?maxResults=100&startAt="+strconv.Itoa(start), nil, &res)
		if err != nil {
			return nil, err
		}
		page := res.Values
		if page == nil {
			page = res.IssueTypes
		}
		if page == nil {
			page = res.Fields
		}
		if issueType != "" {
			for _, f := range page {
				if f["fieldId"] == nil {
					for _, key := range []string{"key", "id", "fieldKey"} {
						if f[key] != nil {
							f["fieldId"] = f[key]
							break
						}
					}
				}
				if f["schema"] == nil {
					f["schema"] = map[string]string{"type": "string"}
				}
			}
		}
		rows = append(rows, page...)
		start += len(page)
		if res.IsLast || len(page) == 0 || start >= res.Total {
			break
		}
	}
	return map[string]any{"values": rows}, nil
}
