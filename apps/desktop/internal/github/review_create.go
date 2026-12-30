package github

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

type NewReview struct {
	Title        string   `json:"title"`
	Body         string   `json:"body"`
	Base         string   `json:"base"`
	Head         string   `json:"head"`
	Draft        bool     `json:"draft"`
	Labels       []string `json:"labels"`
	Assignees    []string `json:"assignees"`
	Reviewers    []string `json:"reviewers"`
	Milestone    int64    `json:"milestone"`
	Squash       *bool    `json:"squash"`
	RemoveSource *bool    `json:"removeSource"`
}

type CreatedReview struct {
	URL     string `json:"url"`
	Number  int    `json:"number"`
	Warning string `json:"warning,omitempty"`
}

type ReviewForm struct {
	DefaultBranch string          `json:"defaultBranch"`
	Templates     []IssueTemplate `json:"templates"`
	Triage        bool            `json:"triage"`
	Squash        string          `json:"squash,omitempty"`
	RemoveSource  bool            `json:"removeSource,omitempty"`
}

type ComparedCommit struct {
	SHA     string `json:"sha"`
	Message string `json:"message"`
	Author  string `json:"author"`
	Date    string `json:"date"`
}

type Comparison struct {
	Commits  []ComparedCommit `json:"commits"`
	Total    int              `json:"total"`
	Files    int              `json:"files"`
	Limited  bool             `json:"limited,omitempty"`
	Existing *CreatedReview   `json:"existing,omitempty"`
}

func ReadReviewForm(ctx context.Context, repo string) (ReviewForm, error) {
	owner, name, _ := strings.Cut(repo, "/")
	form := ReviewForm{Templates: []IssueTemplate{}}
	var reply struct {
		Data struct {
			Repository *struct {
				ViewerPermission     string
				DefaultBranchRef     *struct{ Name string }
				PullRequestTemplates []struct{ Filename, Body string }
			}
		}
	}
	if err := graph(ctx, &reply, `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){viewerPermission defaultBranchRef{name} pullRequestTemplates{filename body}}}`, "-f", "owner="+owner, "-f", "name="+name); err != nil {
		return form, err
	}
	found := reply.Data.Repository
	if found == nil {
		return form, errors.New("GitHub repository is unavailable. Check the origin and repository access")
	}
	if found.DefaultBranchRef != nil {
		form.DefaultBranch = found.DefaultBranchRef.Name
	}
	form.Triage = slices.Contains([]string{"ADMIN", "MAINTAIN", "WRITE", "TRIAGE"}, found.ViewerPermission)
	for _, template := range found.PullRequestTemplates {
		if strings.TrimSpace(template.Body) == "" {
			continue
		}
		title := strings.TrimSuffix(template.Filename[strings.LastIndex(template.Filename, "/")+1:], ".md")
		form.Templates = append(form.Templates, IssueTemplate{File: template.Filename, Name: title, Body: template.Body})
	}
	return form, nil
}

func Compare(ctx context.Context, repo, base, head string) (Comparison, error) {
	out := Comparison{Commits: []ComparedCommit{}}
	raw, err := Run(ctx, "", "api", "repos/"+repo+"/compare/"+url.PathEscape(base)+"..."+url.PathEscape(head)+"?per_page=100")
	if err != nil {
		return out, err
	}
	var reply struct {
		Total   int `json:"total_commits"`
		Files   []struct{ Filename string }
		Commits []struct {
			SHA    string
			Commit struct {
				Message string
				Author  struct{ Name, Date string }
			}
		}
	}
	if err := json.Unmarshal(raw, &reply); err != nil {
		return out, err
	}
	out.Total, out.Files, out.Limited = reply.Total, len(reply.Files), len(reply.Files) >= 300
	for _, entry := range reply.Commits {
		out.Commits = append(out.Commits, ComparedCommit{SHA: entry.SHA, Message: strings.TrimSpace(entry.Commit.Message), Author: entry.Commit.Author.Name, Date: entry.Commit.Author.Date})
	}
	slices.Reverse(out.Commits)
	return out, nil
}

func OpenReview(ctx context.Context, repo, base, head string) (*CreatedReview, error) {
	owner, _, _ := strings.Cut(repo, "/")
	raw, err := Run(ctx, "", "api", "repos/"+repo+"/pulls?"+url.Values{"state": {"open"}, "head": {owner + ":" + head}, "base": {base}}.Encode())
	if err != nil {
		return nil, err
	}
	var rows []struct {
		Number int
		URL    string `json:"html_url"`
	}
	if err := json.Unmarshal(raw, &rows); err != nil || len(rows) == 0 {
		return nil, err
	}
	if rows[0].Number < 1 {
		return nil, nil
	}
	return &CreatedReview{Number: rows[0].Number, URL: rows[0].URL}, nil
}

func SearchBranches(ctx context.Context, repo, search string) ([]string, error) {
	owner, name, _ := strings.Cut(repo, "/")
	var reply struct {
		Data struct {
			Repository *struct {
				Refs *struct{ Nodes []struct{ Name string } }
			}
		}
	}
	if err := graph(ctx, &reply, `query($owner:String!,$name:String!,$search:String!){repository(owner:$owner,name:$name){refs(refPrefix:"refs/heads/",query:$search,first:50,orderBy:{field:TAG_COMMIT_DATE,direction:DESC}){nodes{name}}}}`, "-f", "owner="+owner, "-f", "name="+name, "-f", "search="+search); err != nil {
		return nil, err
	}
	names := []string{}
	if reply.Data.Repository != nil && reply.Data.Repository.Refs != nil {
		for _, ref := range reply.Data.Repository.Refs.Nodes {
			names = append(names, ref.Name)
		}
	}
	return names, nil
}

func CreateReview(ctx context.Context, repo string, review NewReview) (CreatedReview, error) {
	raw, err := Send(ctx, "POST", "repos/"+repo+"/pulls", map[string]any{"title": review.Title, "body": review.Body, "base": review.Base, "head": review.Head, "draft": review.Draft})
	if err != nil {
		return CreatedReview{}, err
	}
	var saved struct {
		URL    string `json:"html_url"`
		Number int
	}
	if err := json.Unmarshal(raw, &saved); err != nil {
		return CreatedReview{}, err
	}
	if saved.URL == "" {
		return CreatedReview{}, errors.New("GitHub returned no pull request URL. Check the list before trying again.")
	}
	out := CreatedReview{URL: saved.URL, Number: saved.Number}
	fields := map[string]any{}
	if len(review.Labels) > 0 {
		fields["labels"] = review.Labels
	}
	if len(review.Assignees) > 0 {
		fields["assignees"] = review.Assignees
	}
	if review.Milestone > 0 {
		fields["milestone"] = review.Milestone
	}
	number := strconv.Itoa(saved.Number)
	var failed []string
	if len(fields) > 0 {
		if _, err := Send(ctx, "PATCH", "repos/"+repo+"/issues/"+number, fields); err != nil {
			failed = append(failed, err.Error())
		}
	}
	if len(review.Reviewers) > 0 {
		if _, err := Send(ctx, "POST", "repos/"+repo+"/pulls/"+number+"/requested_reviewers", map[string]any{"reviewers": review.Reviewers}); err != nil {
			failed = append(failed, err.Error())
		}
	}
	out.Warning = strings.Join(failed, "; ")
	return out, nil
}
