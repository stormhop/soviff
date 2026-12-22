package api

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/jira"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
)

var jiraKey = regexp.MustCompile(`^[A-Z][A-Z0-9_]*-[0-9]+$`)

func jiraIssueRow(issue jira.Issue) map[string]any {
	row := map[string]any{"key": issue.Key, "title": issue.Title, "status": issue.Status.Name, "type": issue.IssueType.Name, "url": issue.URL}
	if issue.Assignee != nil {
		row["assignee"] = issue.Assignee.DisplayName
	}
	if issue.Priority != nil {
		row["priority"] = issue.Priority.Name
	}
	return row
}

func (h *Harness) cliJira(ctx context.Context, command string, f orchestration.Flags) (any, error) {
	if slices.Contains([]string{"comment", "move", "create"}, command) && !h.currentAppSettings().AgentJiraWrites {
		return nil, orchestration.Fail("disabled", "Agents cannot change Jira issues. The user can allow it in Settings → Integrations")
	}
	entries, err := jiraClientsForSite(ctx, "")
	if err != nil {
		return nil, err
	}
	if len(entries) == 0 {
		return nil, errors.New("Connect Jira in Settings → Integrations")
	}
	return runJiraCommand(ctx, entries[0].client, command, f)
}

func runJiraCommand(ctx context.Context, client jira.Client, command string, f orchestration.Flags) (any, error) {
	key := strings.ToUpper(strings.TrimSpace(f["key"]))
	if command != "list" && command != "create" && !jiraKey.MatchString(key) {
		return nil, orchestration.Fail("invalid_argument", "Pass an issue key such as APP-123 in --key")
	}
	switch command {
	case "list":
		filter := f["filter"]
		if filter == "" {
			filter = "assigned"
		}
		if !slices.Contains([]string{"assigned", "reported", "all", "done"}, filter) {
			return nil, orchestration.Fail("invalid_argument", "Choose --filter assigned, reported, all or done")
		}
		limit := 30
		if f["limit"] != "" {
			n, err := strconv.Atoi(f["limit"])
			if err != nil || n < 1 || n > 100 {
				return nil, orchestration.Fail("invalid_argument", "Limit must be between 1 and 100")
			}
			limit = n
		}
		issues, _, err := client.ListIssuePage(ctx, strings.ToUpper(f["project"]), filter, f["query"], nil, false, "", "", "", "")
		if err != nil {
			return nil, err
		}
		rows := []map[string]any{}
		for _, issue := range issues[:min(limit, len(issues))] {
			rows = append(rows, jiraIssueRow(issue))
		}
		return rows, nil
	case "show":
		issue, err := client.GetIssue(ctx, key, "", "")
		if err != nil {
			return nil, err
		}
		row := jiraIssueRow(issue)
		row["description"] = issue.Description
		row["labels"] = issue.Labels
		if issue.Parent != nil {
			row["parent"] = issue.Parent.Key
		}
		comments, err := client.ListIssueComments(ctx, key)
		if err != nil {
			return nil, err
		}
		list := []map[string]string{}
		for _, comment := range comments {
			entry := map[string]string{"body": comment.Body, "createdAt": comment.CreatedAt}
			if comment.User != nil {
				entry["author"] = comment.User.DisplayName
			}
			list = append(list, entry)
		}
		row["comments"] = list
		return row, nil
	case "transitions":
		transitions, err := client.ListTransitions(ctx, key)
		if err != nil {
			return nil, err
		}
		names := []string{}
		for _, transition := range transitions {
			names = append(names, transition.To.Name)
		}
		return names, nil
	case "comment":
		if strings.TrimSpace(f["body"]) == "" {
			return nil, orchestration.Fail("invalid_argument", "Pass the comment text in --body")
		}
		comment, err := client.AddIssueComment(ctx, key, f["body"])
		if err != nil {
			return nil, err
		}
		return map[string]string{"key": key, "commentId": comment.ID}, nil
	case "move":
		transitions, err := client.ListTransitions(ctx, key)
		if err != nil {
			return nil, err
		}
		names := []string{}
		for _, transition := range transitions {
			if strings.EqualFold(transition.To.Name, f["status"]) || strings.EqualFold(transition.Name, f["status"]) {
				if err := client.UpdateIssue(ctx, key, jira.IssueUpdate{TransitionID: transition.ID}); err != nil {
					return nil, err
				}
				return map[string]string{"key": key, "status": transition.To.Name}, nil
			}
			names = append(names, transition.To.Name)
		}
		return nil, orchestration.Fail("invalid_argument", "This issue can move to: "+strings.Join(names, ", "))
	case "create":
		if strings.TrimSpace(f["title"]) == "" || strings.TrimSpace(f["project"]) == "" {
			return nil, orchestration.Fail("invalid_argument", "Pass --project and --title")
		}
		projects, err := client.ListProjects(ctx, "", "")
		if err != nil {
			return nil, err
		}
		index := slices.IndexFunc(projects, func(project jira.Project) bool { return strings.EqualFold(project.Key, f["project"]) })
		if index < 0 {
			return nil, orchestration.Fail("not_found", "Project "+f["project"]+" was not found")
		}
		types, err := client.ListIssueTypes(ctx, projects[index].ID)
		if err != nil {
			return nil, err
		}
		wanted := f["type"]
		if wanted == "" {
			wanted = "Task"
		}
		names := []string{}
		for _, issueType := range types {
			if strings.EqualFold(issueType.Name, wanted) {
				return client.CreateIssueFull(ctx, jira.CreateIssueArgs{ProjectID: projects[index].ID, IssueTypeID: issueType.ID, Title: f["title"], Description: f["body"]})
			}
			names = append(names, issueType.Name)
		}
		return nil, orchestration.Fail("invalid_argument", "Choose --type: "+strings.Join(names, ", "))
	}
	return nil, orchestration.Fail("invalid_argument", "Unknown Jira command")
}
