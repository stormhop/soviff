package github

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

type Task struct {
	Reviewers []string `json:"reviewers,omitempty"`
	Checks    string   `json:"checks,omitempty"`
	Provider  string   `json:"provider"`
	ProjectID string   `json:"projectId"`
	ID        string   `json:"id"`
	Number    int      `json:"number"`
	Title     string   `json:"title"`
	Body      string   `json:"body"`
	URL       string   `json:"url"`
	Kind      string   `json:"kind"`
	State     string   `json:"state"`
	Labels    []string `json:"labels"`
	Assignees []string `json:"assignees"`
	Updated   string   `json:"updated"`
	Branch    string   `json:"branch,omitempty"`
}

func Tasks(ctx context.Context, dir, repo, search string, page int) ([]Task, error) {
	q := url.Values{"q": {"repo:" + repo + " " + search}, "sort": {"updated"}, "per_page": {"100"}, "page": {strconv.Itoa(page)}}
	data, err := Run(ctx, dir, "api", "search/issues?"+q.Encode())
	if err != nil {
		return nil, err
	}
	var res struct {
		Items []struct {
			Number             int
			Title, Body, State string
			Updated            string    `json:"updated_at"`
			URL                string    `json:"html_url"`
			PR                 *struct{} `json:"pull_request"`
			Labels             []struct{ Name string }
			Assignees          []struct{ Login string }
		}
	}
	if err = json.Unmarshal(data, &res); err != nil {
		return nil, err
	}
	out := []Task{}
	for _, v := range res.Items {
		t := Task{Provider: "GitHub", Number: v.Number, ID: fmt.Sprintf("#%d", v.Number), Title: v.Title, URL: v.URL, Body: v.Body, State: v.State, Updated: v.Updated, Kind: "Issue"}
		if v.PR != nil {
			t.Kind = "PR"
		}
		for _, a := range v.Assignees {
			t.Assignees = append(t.Assignees, a.Login)
		}
		for _, l := range v.Labels {
			t.Labels = append(t.Labels, l.Name)
		}
		out = append(out, t)
	}
	aliases := []string{}
	for i, t := range out {
		if t.Kind == "PR" {
			aliases = append(aliases, fmt.Sprintf("p%d:pullRequest(number:%d){state isDraft headRefName reviewRequests(first:20){nodes{requestedReviewer{... on User{login} ... on Team{slug}}}} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}", i, t.Number))
		}
	}
	if len(aliases) > 0 {
		owner, name, _ := strings.Cut(repo, "/")
		data, err := Run(ctx, dir, "api", "graphql", "-f", "owner="+owner, "-f", "repo="+name, "-f", "query=query TaskReviews($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){"+strings.Join(aliases, " ")+"}}")
		if err != nil {
			return nil, err
		}
		var res struct {
			Data struct {
				Repository map[string]struct {
					node
					Commits struct {
						Nodes []struct {
							Commit struct{ StatusCheckRollup struct{ State string } }
						}
					}
				}
			}
		}
		if err = json.Unmarshal(data, &res); err != nil {
			return nil, err
		}
		for i := range out {
			if pr, ok := res.Data.Repository[fmt.Sprintf("p%d", i)]; ok {
				r := pr.normalized()
				out[i].Reviewers = r.Reviewers
				out[i].State = r.State
				out[i].Branch = r.Branch
				if len(pr.Commits.Nodes) > 0 {
					out[i].Checks = pr.Commits.Nodes[0].Commit.StatusCheckRollup.State
				}
			}
		}
	}
	return out, nil
}
func Create(ctx context.Context, dir, repo, title, body, base, head string, draft bool, labels []string) (string, error) {
	args := []string{"issue", "create", "--repo", repo, "--title", title, "--body", body}
	if head != "" {
		args = []string{"pr", "create", "--repo", repo, "--head", head, "--base", base, "--title", title, "--body", body}
		if draft {
			args = append(args, "--draft")
		}
	}
	for _, l := range labels {
		args = append(args, "--label", l)
	}
	out, err := Run(ctx, dir, args...)
	return strings.TrimSpace(string(out)), err
}
