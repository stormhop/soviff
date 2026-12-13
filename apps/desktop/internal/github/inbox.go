package github

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

type IssueFilter struct {
	State    string `json:"state"`
	Assignee string `json:"assignee"`
	Label    string `json:"label"`
}

func Inbox(ctx context.Context, query string, page int, issues bool) ([]Task, error) {
	q := url.Values{"q": {query}, "per_page": {"30"}, "page": {strconv.Itoa(page)}, "sort": {"updated"}}
	data, err := Run(ctx, "", "api", "search/issues?"+q.Encode())
	if err != nil {
		return nil, err
	}
	var res struct {
		Items []struct {
			Number             int
			Title, Body, State string
			Draft              bool
			URL                string `json:"html_url"`
			Updated            string `json:"updated_at"`
			User               struct{ Login string }
			Labels             []taskLabel
			Assignees          []struct{ Login string }
		}
	}
	if err = json.Unmarshal(data, &res); err != nil {
		return nil, err
	}
	rows := []Task{}
	for _, v := range res.Items {
		u, e := url.Parse(v.URL)
		if e != nil {
			return nil, e
		}
		kind, path := "PR", "/pull/"
		if issues {
			kind, path = "Issue", "/issues/"
		}
		full := strings.TrimPrefix(u.Path, "/")
		i := strings.LastIndex(full, path)
		if i <= 0 {
			continue
		}
		repo := full[:i]
		row := Task{Provider: "GitHub", Repo: repo, Author: v.User.Login, Number: v.Number, ID: fmt.Sprintf("#%d", v.Number), Title: v.Title, URL: v.URL, Body: v.Body, State: v.State, Updated: v.Updated, Kind: kind}
		if v.Draft && !issues {
			row.State = "Draft"
		}
		row.setLabels(v.Labels)
		for _, user := range v.Assignees {
			row.Assignees = append(row.Assignees, user.Login)
		}
		rows = append(rows, row)
	}
	return rows, nil
}

func FailedJobs(ctx context.Context, dir, repo, run string) (string, error) {
	if _, err := strconv.ParseUint(run, 10, 64); err != nil {
		return "", err
	}
	data, err := Run(ctx, dir, "api", "repos/"+repo+"/actions/runs/"+run+"/jobs?per_page=100")
	if err != nil {
		return "", err
	}
	var jobs struct {
		Jobs []struct {
			Name, Conclusion string
			Steps            []struct{ Name, Conclusion string }
			URL              string `json:"html_url"`
		}
	}
	if err = json.Unmarshal(data, &jobs); err != nil {
		return "", err
	}
	var lines []string
	for _, job := range jobs.Jobs {
		if job.Conclusion == "failure" {
			lines = append(lines, job.Name, job.URL)
			for _, step := range job.Steps {
				if step.Conclusion == "failure" {
					lines = append(lines, step.Name)
				}
			}
		}
	}
	return strings.Join(lines, "\n"), nil
}
