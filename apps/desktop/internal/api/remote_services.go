package api

import (
	"context"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/remote"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func (a *API) RemoteTasks(ctx context.Context, project, service string) ([]remote.Task, error) {
	db := a.Harness.DB()
	p, err := db.Project(project)
	if err != nil || p.Task != nil {
		return nil, errRemoteChanged
	}
	rows := []remote.Task{}
	if service == "Jira" {
		issues, err := db.ProjectIssues(project)
		if err != nil {
			return nil, err
		}
		for _, issue := range issues {
			item := remote.Task{ID: issue.Key, Title: issue.Title, Kind: issue.Type}
			if issue.SiteID != "" && jiraKey.MatchString(issue.Key) {
				entries, err := jiraClientsForSite(ctx, issue.SiteID)
				if err == nil && len(entries) > 0 {
					acc := entries[0]
					if current, e := acc.client.GetIssue(ctx, issue.Key, acc.account.ID, acc.account.DisplayName); e == nil {
						item.Title = current.Title
						item.State = current.Status.Name
						item.Kind = current.IssueType.Name
					}
				}
			}
			rows = append(rows, item)
		}
		return rows, nil
	}
	if service != "GitHub" && service != "GitLab" {
		return nil, errRemoteChanged
	}
	accounts, err := loadHosted(ctx)
	if err != nil {
		return nil, err
	}
	accounts, err = a.accountsForProject(accounts, p)
	if err != nil {
		return nil, err
	}
	host, repo := remoteRepository(p.Path)
	if accounts.remote(host) != service {
		return nil, errRemoteChanged
	}
	list := github.Tasks
	if service == "GitLab" {
		list = gitlab.Tasks
	}
	tasks, err := list(tracker.WithHosted(ctx, accounts.current(service)), p.Path, repo, "", 1)
	if err != nil {
		return nil, err
	}
	for _, t := range tasks {
		if t.Provider != service {
			continue
		}
		rows = append(rows, remote.Task{ID: t.ID, Title: t.Title, Kind: t.Kind, State: t.State, Checks: t.Checks, Branch: t.Branch})
	}
	return rows, nil
}
