package github

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

type Participant struct {
	Name      string `json:"name,omitempty"`
	AvatarURL string `json:"avatarUrl,omitempty"`
}

type Task struct {
	HeadSHA      string                 `json:"headSha,omitempty"`
	Fork         bool                   `json:"fork,omitempty"`
	Participants map[string]Participant `json:"participants,omitempty"`
	TargetBranch string                 `json:"targetBranch,omitempty"`
	Milestone    string                 `json:"milestone,omitempty"`
	Created      string                 `json:"created,omitempty"`
	NotesCount   *int                   `json:"notesCount,omitempty"`
	Conflicts    bool                   `json:"conflicts,omitempty"`
	PipelineID   int                    `json:"pipelineId,omitempty"`
	OpenThreads  *int                   `json:"openThreads,omitempty"`
	Repo         string                 `json:"repo,omitempty"`
	Author       string                 `json:"author,omitempty"`
	Reviewers    []string               `json:"reviewers,omitempty"`
	Checks       string                 `json:"checks,omitempty"`
	Provider     string                 `json:"provider"`
	ProjectID    string                 `json:"projectId"`
	ID           string                 `json:"id"`
	Number       int                    `json:"number"`
	Title        string                 `json:"title"`
	Body         string                 `json:"body"`
	URL          string                 `json:"url"`
	Kind         string                 `json:"kind"`
	State        string                 `json:"state"`
	Labels       []string               `json:"labels"`
	LabelColors  map[string]string      `json:"labelColors,omitempty"`
	Assignees    []string               `json:"assignees"`
	Updated      string                 `json:"updated"`
	Branch       string                 `json:"branch,omitempty"`
}

type taskLabel struct {
	Name, Color string
}

func (task *Task) setLabels(labels []taskLabel) {
	for _, label := range labels {
		task.Labels = append(task.Labels, label.Name)
		if label.Color != "" {
			if task.LabelColors == nil {
				task.LabelColors = make(map[string]string)
			}
			task.LabelColors[label.Name] = label.Color
		}
	}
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
			Labels             []taskLabel
			User               struct{ Login string }
			Assignees          []struct{ Login string }
		}
	}
	if err = json.Unmarshal(data, &res); err != nil {
		return nil, err
	}
	out := []Task{}
	for _, v := range res.Items {
		t := Task{Provider: "GitHub", Author: v.User.Login, Number: v.Number, ID: fmt.Sprintf("#%d", v.Number), Title: v.Title, URL: v.URL, Body: v.Body, State: v.State, Updated: v.Updated, Kind: "Issue"}
		if v.PR != nil {
			t.Kind = "PR"
		}
		for _, a := range v.Assignees {
			t.Assignees = append(t.Assignees, a.Login)
		}
		t.setLabels(v.Labels)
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
