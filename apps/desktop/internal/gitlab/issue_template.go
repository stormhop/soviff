package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"sync"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func notFound(err error) bool {
	var status *tracker.HostedStatusError
	if errors.As(err, &status) {
		return status.StatusCode == http.StatusNotFound
	}
	return err != nil && strings.Contains(strings.ToLower(err.Error()), "404 not found")
}

func ReadIssueForm(ctx context.Context, repo string) (github.IssueForm, error) {
	form := github.IssueForm{Templates: []github.IssueTemplate{}, Links: []github.IssueLink{}, Blank: true, Triage: true}
	if !validPipelineRepo(repo) {
		return form, errors.New("Invalid GitLab repository")
	}
	templates, invalid, err := readTemplates(ctx, repo, "issues")
	form.Templates, form.Invalid = templates, invalid
	return form, err
}

func readTemplates(ctx context.Context, repo, kind string) ([]github.IssueTemplate, []string, error) {
	templates := []github.IssueTemplate{}
	path := endpoint(repo) + "templates/" + kind
	entries, err := getList[struct{ Key, Name string }](ctx, path)
	if notFound(err) {
		return templates, nil, nil
	}
	if err != nil {
		return templates, nil, err
	}
	loaded, failures := make([]*github.IssueTemplate, len(entries)), make([]error, len(entries))
	slots := make(chan struct{}, 8)
	var wait sync.WaitGroup
	for i, entry := range entries {
		wait.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			raw, err := Run(ctx, "api", path+"/"+url.PathEscape(entry.Key))
			if err != nil {
				failures[i] = err
				return
			}
			var file struct{ Content string }
			if failures[i] = json.Unmarshal(raw, &file); failures[i] == nil {
				loaded[i] = &github.IssueTemplate{File: entry.Key, Name: entry.Name, Body: file.Content}
			}
		})
	}
	wait.Wait()
	var invalid []string
	for i, template := range loaded {
		if template == nil {
			invalid = append(invalid, entries[i].Name)
			continue
		}
		templates = append(templates, *template)
	}
	if len(entries) > 0 && len(templates) == 0 {
		return templates, invalid, errors.Join(failures...)
	}
	return templates, invalid, nil
}

func CreateIssue(ctx context.Context, repo string, issue github.NewIssue) (github.CreatedIssue, error) {
	if !validPipelineRepo(repo) {
		return github.CreatedIssue{}, errors.New("Invalid GitLab repository")
	}
	fields := map[string]any{"title": issue.Title, "description": issue.Body}
	if len(issue.Labels) > 0 {
		fields["labels"] = strings.Join(issue.Labels, ",")
	}
	if len(issue.Assignees) > 0 {
		ids, err := userIDs(ctx, issue.Assignees)
		if err != nil {
			return github.CreatedIssue{}, err
		}
		fields["assignee_ids"] = ids
	}
	if issue.Milestone > 0 {
		fields["milestone_id"] = issue.Milestone
	}
	raw, err := sendJSON(ctx, "POST", endpoint(repo)+"issues", fields)
	if err != nil {
		return github.CreatedIssue{}, err
	}
	var saved item
	if err := json.Unmarshal(raw, &saved); err != nil {
		return github.CreatedIssue{}, err
	}
	if saved.URL == "" {
		return github.CreatedIssue{}, errors.New("GitLab returned no issue URL. Check the issue list before trying again.")
	}
	return github.CreatedIssue{URL: saved.URL, Number: saved.IID}, nil
}
