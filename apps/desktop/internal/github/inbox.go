package github

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

type Person struct {
	Login     string `json:"login"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatar_url"`
}

func (p Person) AddTo(task *Task) {
	if p.Login == "" || p.AvatarURL == "" && p.Name == "" {
		return
	}
	if task.Participants == nil {
		task.Participants = map[string]Participant{}
	}
	profile := task.Participants[p.Login]
	if p.Name != "" {
		profile.Name = p.Name
	}
	if p.AvatarURL != "" {
		profile.AvatarURL = p.AvatarURL
	}
	task.Participants[p.Login] = profile
}

type IssueFilter struct {
	State     string `json:"state"`
	Author    string `json:"author"`
	Assignee  string `json:"assignee"`
	Label     string `json:"label"`
	Milestone string `json:"milestone"`
	OrderBy   string `json:"orderBy"`
	Sort      string `json:"sort"`
	PerPage   int    `json:"-"`
}

func Inbox(ctx context.Context, query string, page int, issues bool) ([]Task, error) {
	return SortedInbox(ctx, query, "updated", "desc", page, issues)
}

func SortedInbox(ctx context.Context, query, sort, order string, page int, issues bool) ([]Task, error) {
	q := url.Values{"q": {query}, "per_page": {"30"}, "page": {strconv.Itoa(page)}, "sort": {sort}, "order": {order}}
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
			Created            string `json:"created_at"`
			Comments           *int
			Milestone          *struct{ Title string }
			PR                 *struct {
				Merged *string `json:"merged_at"`
			} `json:"pull_request"`
			User      Person
			Labels    []taskLabel
			Assignees []Person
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
		row := Task{Provider: "GitHub", Repo: repo, Author: v.User.Login, Number: v.Number, ID: fmt.Sprintf("#%d", v.Number), Title: v.Title, URL: v.URL, Body: v.Body, State: v.State, Updated: v.Updated, Kind: kind, Created: v.Created, NotesCount: v.Comments}
		if v.Draft && !issues {
			row.State = "Draft"
		}
		if v.PR != nil && v.PR.Merged != nil {
			row.State = "merged"
		}
		if v.Milestone != nil {
			row.Milestone = v.Milestone.Title
		}
		v.User.AddTo(&row)
		row.setLabels(v.Labels)
		for _, user := range v.Assignees {
			row.Assignees = append(row.Assignees, user.Login)
			user.AddTo(&row)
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
