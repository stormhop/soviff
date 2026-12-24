package api

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/jira"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func jiraClientsForSite(ctx context.Context, siteID string) ([]struct {
	account tracker.JiraAccount
	client  jira.Client
}, error) {
	store, err := tracker.LoadJiraStore(ctx)
	if err != nil {
		return nil, err
	}
	if len(store.Sites) == 0 {
		return nil, errors.New("Not connected to Jira")
	}
	var accounts []tracker.JiraAccount
	if trimmed := strings.TrimSpace(siteID); trimmed != "" && trimmed != "all" {
		if found := store.Find(trimmed); found != nil {
			accounts = []tracker.JiraAccount{*found}
		} else {
			return nil, errors.New("Jira site not found")
		}
	} else if trimmed == "all" {
		accounts = store.Sites
	} else {
		if active, ok := store.Active(); ok {
			accounts = []tracker.JiraAccount{active}
		}
	}
	out := make([]struct {
		account tracker.JiraAccount
		client  jira.Client
	}, 0, len(accounts))
	for _, acc := range accounts {
		apiURL := acc.SiteURL
		if acc.AuthType != "server" && acc.APIBaseURL != "" {
			apiURL = acc.APIBaseURL
		}
		out = append(out, struct {
			account tracker.JiraAccount
			client  jira.Client
		}{
			account: acc,
			client: jira.Client{
				Client:    tracker.Client{URL: apiURL, Email: acc.Email, Token: acc.Token, HTTP: integrationHTTPClient},
				BrowseURL: acc.SiteURL,
				AuthType:  acc.AuthType,
			},
		})
	}
	return out, nil
}

func (a *API) jiraChatTime(r Request) (any, error) {
	var body struct{ From, To string }
	if err := json.Unmarshal(r.Jira, &body); err != nil {
		return nil, errors.New("Invalid Jira request payload")
	}
	from, err := time.ParseInLocation(time.DateOnly, body.From, time.Local)
	if err != nil {
		return nil, errors.New("Invalid date")
	}
	to, err := time.ParseInLocation(time.DateOnly, body.To, time.Local)
	if err != nil || to.Before(from) || to.Sub(from) > 62*24*time.Hour {
		return nil, errors.New("Invalid date")
	}
	db := a.Harness.DB()
	if db == nil {
		return nil, errors.New("Thread store is unavailable")
	}
	return db.IssueChatTime(from, to.AddDate(0, 0, 1))
}

func (a *API) jiraRoute(ctx context.Context, route string, r Request) (any, error) {
	if route == "jira/chat-time" {
		return a.jiraChatTime(r)
	}
	var body struct {
		Scope                   jira.BoardScope    `json:"scope"`
		Worklog                 jira.WorklogChange `json:"worklog"`
		Name                    string             `json:"name"`
		Pick                    string             `json:"pick"`
		From                    string             `json:"from"`
		To                      string             `json:"to"`
		Cursors                 map[string]string  `json:"cursors"`
		Blocked                 bool
		BoardID, SprintID, Rank int
		Before, After           string
		SiteID                  string               `json:"siteId"`
		ProjectKey              string               `json:"projectKey"`
		ProjectID               string               `json:"projectId"`
		IssueTypeID             string               `json:"issueTypeId"`
		Key                     string               `json:"key"`
		Filter                  string               `json:"filter"`
		FilterID                string               `json:"filterId"`
		Query                   string               `json:"query"`
		Statuses                []string             `json:"statuses"`
		CurrentSprint           bool                 `json:"currentSprint"`
		Body                    string               `json:"body"`
		Create                  jira.CreateIssueArgs `json:"create"`
		Update                  jira.IssueUpdate     `json:"update"`
	}
	if len(r.Jira) > 0 {
		if err := json.Unmarshal(r.Jira, &body); err != nil {
			return nil, errors.New("Invalid Jira request payload")
		}
	}
	if body.SiteID == "" {
		body.SiteID = r.EntityID
	}
	if body.Key == "" {
		body.Key = r.ID
	}
	if body.Query == "" {
		body.Query = r.Search
	}

	switch route {
	case "jira/boards", "jira/sprints", "jira/rank", "jira/edit-fields", "jira/board/config", "jira/board/issues", "jira/board/totals", "jira/board/times", "jira/myself", "jira/pick", "jira/worklogs", "jira/issue-worklogs", "jira/worklog/save", "jira/worklog/delete":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		client := entries[0].client
		switch route {
		case "jira/board/config":
			return client.BoardConfig(ctx, body.BoardID)
		case "jira/board/issues":
			return client.BoardView(ctx, body.Scope, entries[0].account.ID, entries[0].account.DisplayName)
		case "jira/board/totals":
			return client.BoardTotals(ctx, body.Scope)
		case "jira/board/times":
			return client.BoardStatusTimes(ctx, body.BoardID), nil
		case "jira/myself":
			user, _, err := client.Myself(ctx)
			return user, err
		case "jira/pick":
			return client.PickIssues(ctx, body.Query, body.Pick)
		case "jira/worklogs":
			return client.Worklogs(ctx, body.From, body.To)
		case "jira/issue-worklogs":
			return client.IssueWorklogs(ctx, body.Key)
		case "jira/worklog/save":
			return client.SaveWorklog(ctx, body.Worklog, time.Now()), nil
		case "jira/worklog/delete":
			return true, client.DeleteWorklog(ctx, body.Worklog.Key, body.Worklog.ID)
		case "jira/rank":
			return true, client.Rank(ctx, body.Key, body.Before, body.After, body.Rank)
		case "jira/edit-fields":
			return client.EditFields(ctx, body.Key)
		}
		return client.BoardOptions(ctx, body.ProjectKey, body.Name, body.BoardID)
	case "jira/projects":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		all := []jira.Project{}
		for _, entry := range entries {
			projects, err := entry.client.ListProjects(ctx, entry.account.ID, entry.account.DisplayName)
			if err != nil {
				if len(entries) == 1 {
					return nil, err
				}
				continue
			}
			all = append(all, projects...)
		}
		return all, nil

	case "jira/filters":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		return entries[0].client.ListFavouriteFilters(ctx)

	case "jira/issues":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		if body.BoardID > 0 && len(entries) == 1 {
			entry := entries[0]
			return entry.client.BoardIssues(ctx, body.BoardID, body.SprintID, body.Blocked, body.Filter, body.Query, body.Statuses, body.CurrentSprint, body.FilterID, entry.account.ID, entry.account.DisplayName)
		}
		all := []jira.Issue{}
		next := map[string]string{}
		for _, entry := range entries {
			cursor, requested := body.Cursors[entry.account.ID]
			if len(body.Cursors) > 0 && !requested {
				continue
			}
			issues, more, err := entry.client.ListIssuePage(
				ctx,
				body.ProjectKey,
				body.Filter,
				body.Query,
				body.Statuses,
				body.CurrentSprint,
				body.FilterID,
				entry.account.ID,
				entry.account.DisplayName,
				cursor,
			)
			if err != nil {
				if len(entries) == 1 {
					return nil, err
				}
				continue
			}
			all = append(all, issues...)
			if more != "" {
				next[entry.account.ID] = more
			}
		}
		if body.Cursors != nil {
			return map[string]any{"issues": all, "next": next}, nil
		}
		return all, nil

	case "jira/issue":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		return entries[0].client.GetIssue(ctx, body.Key, entries[0].account.ID, entries[0].account.DisplayName)

	case "jira/transitions":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		return entries[0].client.ListTransitions(ctx, body.Key)

	case "jira/comments":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		return entries[0].client.ListIssueComments(ctx, body.Key)

	case "jira/comment/add":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		comment, err := entries[0].client.AddIssueComment(ctx, body.Key, body.Body)
		if err != nil {
			return jira.CommentResult{OK: false, Error: err.Error()}, nil
		}
		return jira.CommentResult{OK: true, ID: comment.ID, Comment: &comment}, nil

	case "jira/update":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		if err := entries[0].client.UpdateIssue(ctx, body.Key, body.Update); err != nil {
			return jira.MutationResult{OK: false, Error: err.Error()}, nil
		}
		return jira.MutationResult{OK: true}, nil

	case "jira/create":
		siteID := body.SiteID
		if siteID == "" {
			siteID = body.Create.SiteID
		}
		entries, err := jiraClientsForSite(ctx, siteID)
		if err != nil {
			return nil, err
		}
		return entries[0].client.CreateIssueFull(ctx, body.Create)

	case "jira/priorities":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		return entries[0].client.ListPriorities(ctx)

	case "jira/users":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		return entries[0].client.ListAssignableUsers(ctx, body.ProjectKey, body.Query)

	case "jira/issue-types":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		projectRef := body.ProjectID
		if projectRef == "" {
			projectRef = body.ProjectKey
		}
		return entries[0].client.ListIssueTypes(ctx, projectRef)

	case "jira/create-fields":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		projectRef := body.ProjectID
		if projectRef == "" {
			projectRef = body.ProjectKey
		}
		return entries[0].client.ListCreateFields(ctx, projectRef, body.IssueTypeID)

	case "jira/status-order":
		entries, err := jiraClientsForSite(ctx, body.SiteID)
		if err != nil {
			return nil, err
		}
		if body.BoardID > 0 {
			return entries[0].client.BoardOrder(ctx, strconv.Itoa(body.BoardID)), nil
		}
		return entries[0].client.GetProjectStatusOrder(ctx, body.ProjectKey), nil
	}

	return nil, errors.New("Unknown Jira route")
}
