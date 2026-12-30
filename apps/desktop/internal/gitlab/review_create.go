package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"sync"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
)

func ReadReviewForm(ctx context.Context, repo string) (github.ReviewForm, error) {
	form := github.ReviewForm{Templates: []github.IssueTemplate{}, Triage: true}
	if !validPipelineRepo(repo) {
		return form, errors.New("Invalid GitLab repository")
	}
	var project struct {
		DefaultBranch string `json:"default_branch"`
		RemoveSource  bool   `json:"remove_source_branch_after_merge"`
		Squash        string `json:"squash_option"`
		Template      string `json:"merge_requests_template"`
	}
	var projectErr error
	var templates []github.IssueTemplate
	var wait sync.WaitGroup
	wait.Go(func() {
		var raw []byte
		if raw, projectErr = Run(ctx, "api", strings.TrimSuffix(endpoint(repo), "/")); projectErr == nil {
			projectErr = json.Unmarshal(raw, &project)
		}
	})
	wait.Go(func() { templates, _, _ = readTemplates(ctx, repo, "merge_requests") })
	wait.Wait()
	if projectErr != nil {
		return form, projectErr
	}
	if strings.TrimSpace(project.Template) != "" {
		form.Templates = append(form.Templates, github.IssueTemplate{File: "project", Name: "Default", Body: project.Template})
	}
	form.Templates = append(form.Templates, templates...)
	form.DefaultBranch, form.RemoveSource, form.Squash = project.DefaultBranch, project.RemoveSource, project.Squash
	return form, nil
}

func Compare(ctx context.Context, repo, base, head string) (github.Comparison, error) {
	out := github.Comparison{Commits: []github.ComparedCommit{}}
	raw, err := Run(ctx, "api", endpoint(repo)+"repository/compare?"+url.Values{"from": {base}, "to": {head}}.Encode())
	if err != nil {
		return out, err
	}
	var reply struct {
		Commits []struct {
			ID, Message string
			Author      string `json:"author_name"`
			Date        string `json:"authored_date"`
		}
		Diffs   []struct{}
		Timeout bool `json:"compare_timeout"`
	}
	if err := json.Unmarshal(raw, &reply); err != nil {
		return out, err
	}
	out.Total, out.Files, out.Limited = len(reply.Commits), len(reply.Diffs), reply.Timeout
	for i := len(reply.Commits) - 1; i >= 0 && len(out.Commits) < 100; i-- {
		entry := reply.Commits[i]
		out.Commits = append(out.Commits, github.ComparedCommit{SHA: entry.ID, Message: strings.TrimSpace(entry.Message), Author: entry.Author, Date: entry.Date})
	}
	return out, nil
}

func OpenReview(ctx context.Context, repo, base, head string) (*github.CreatedReview, error) {
	raw, err := Run(ctx, "api", endpoint(repo)+"merge_requests?"+url.Values{"state": {"opened"}, "source_branch": {head}, "target_branch": {base}}.Encode())
	if err != nil {
		return nil, err
	}
	var rows []item
	if err := json.Unmarshal(raw, &rows); err != nil || len(rows) == 0 {
		return nil, err
	}
	return &github.CreatedReview{Number: rows[0].IID, URL: rows[0].URL}, nil
}

func CreateReview(ctx context.Context, repo string, review github.NewReview) (github.CreatedReview, error) {
	if !validPipelineRepo(repo) {
		return github.CreatedReview{}, errors.New("Invalid GitLab repository")
	}
	title := review.Title
	if review.Draft {
		title = "Draft: " + title
	}
	fields := map[string]any{"title": title, "description": review.Body, "source_branch": review.Head, "target_branch": review.Base}
	for field, people := range map[string][]string{"assignee_ids": review.Assignees, "reviewer_ids": review.Reviewers} {
		if len(people) == 0 {
			continue
		}
		ids, err := userIDs(ctx, people)
		if err != nil {
			return github.CreatedReview{}, err
		}
		fields[field] = ids
	}
	if len(review.Labels) > 0 {
		fields["labels"] = strings.Join(review.Labels, ",")
	}
	if review.Milestone > 0 {
		fields["milestone_id"] = review.Milestone
	}
	if review.Squash != nil {
		fields["squash"] = *review.Squash
	}
	if review.RemoveSource != nil {
		fields["remove_source_branch"] = *review.RemoveSource
	}
	raw, err := sendJSON(ctx, "POST", endpoint(repo)+"merge_requests", fields)
	if err != nil {
		return github.CreatedReview{}, err
	}
	var saved item
	if err := json.Unmarshal(raw, &saved); err != nil {
		return github.CreatedReview{}, err
	}
	if saved.URL == "" {
		return github.CreatedReview{}, errors.New("GitLab returned no merge request URL. Check the list before trying again.")
	}
	return github.CreatedReview{URL: saved.URL, Number: saved.IID}, nil
}
