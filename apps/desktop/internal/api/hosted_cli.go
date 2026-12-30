package api

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const (
	agentDiffLimit = 256 << 10
	agentLogLimit  = 64000
)

var commitHash = regexp.MustCompile(`^[0-9a-f]{40,64}$`)

type hostedCommand struct {
	provider  string
	lab       bool
	kind      string
	home      string
	repo      string
	all       bool
	project   model.Project
	workspace model.Workspace
	cli       bool
}

func (h *Harness) cliHosted(ctx context.Context, caller, provider, command string, change bool, f orchestration.Flags) (any, error) {
	settings := h.currentAppSettings()
	snap, err := h.GetThread(caller)
	if err != nil {
		return nil, err
	}
	c := hostedCommand{provider: provider, lab: provider == "GitLab", kind: "pr"}
	if c.lab {
		c.kind = "mr"
	}
	if c.workspace, err = h.db.Workspace(snap.Thread.WorkspaceID); err != nil {
		return nil, err
	}
	if c.project, err = h.db.Project(c.workspace.ProjectID); err != nil {
		return nil, err
	}
	space, err := agentSpace(settings, c.project, provider, change)
	if err != nil {
		return nil, err
	}
	hostedMu.RLock()
	accounts, err := loadHosted(ctx)
	hostedMu.RUnlock()
	if err != nil {
		return nil, err
	}
	if accounts = accounts.forSpace(space); !accounts.connected(provider) {
		return nil, agentNotConnected(provider)
	}
	account := accounts.current(provider)
	c.cli = account.ID == ""
	if host, path := remoteRepository(c.project.Path); path != "" && accounts.remote(host) == provider {
		c.home = path
	}
	c.repo = c.home
	if repo := strings.TrimSpace(f["repo"]); repo == "all" {
		c.repo, c.all = "", true
	} else if repo != "" {
		if !hostedPath.MatchString(repo) || strings.Contains(repo, "..") || strings.Contains("/"+repo+"/", "/./") {
			return nil, orchestration.Fail("invalid_argument", "Pass --repo as owner/name")
		}
		c.repo = repo
	}
	result, err := c.run(tracker.WithHosted(ctx, account), command, f)
	return result, hostedTaskError(err)
}

func (c hostedCommand) run(ctx context.Context, command string, f orchestration.Flags) (any, error) {
	target, action, _ := strings.Cut(command, "-")
	if action == "list" {
		return c.list(ctx, target == "issue", f)
	}
	if c.repo == "" {
		if c.all {
			return nil, orchestration.Fail("invalid_argument", "Pass one repository in --repo")
		}
		return nil, orchestration.Fail("not_found", "The origin of this project is not on the connected "+c.provider+" server. Pass --repo to read another repository")
	}
	if target == "job" {
		return c.log(ctx, strings.TrimSpace(f["id"]))
	}
	if strings.TrimSpace(f["body"]) == "" && (action == "comment" || action == "reply") {
		return nil, orchestration.Fail("invalid_argument", "Pass the text in --body")
	}
	if action == "create" {
		return c.create(ctx, target == "issue", f)
	}
	number, err := strconv.Atoi(strings.TrimLeft(f["number"], "#!"))
	if err != nil || number < 1 {
		return nil, orchestration.Fail("invalid_argument", "Pass a number such as 42 in --number")
	}
	switch action {
	case "show":
		if target == "issue" {
			return c.issue(ctx, number)
		}
		return c.review(ctx, number)
	case "diff":
		return c.diff(ctx, number, f["path"])
	case "comment":
		var id string
		if c.lab {
			id, err = gitlab.AddComment(ctx, c.repo, number, target != "issue", f["body"])
		} else {
			id, err = github.AddComment(ctx, c.repo, number, f["body"])
		}
		if err != nil {
			return nil, err
		}
		return map[string]any{"number": number, "comment": id}, nil
	case "reply", "resolve":
		review, err := c.details(ctx, number)
		if err != nil {
			return nil, err
		}
		thread := strings.TrimSpace(f["thread"])
		if !slices.ContainsFunc(review.Comments, func(comment github.Comment) bool { return comment.ID == thread }) {
			return nil, orchestration.Fail("not_found", "Pass the id of an unresolved thread from "+c.kind+"-show in --thread")
		}
		if c.lab {
			err = gitlab.Thread(ctx, "", c.repo, number, thread, action, f["body"])
		} else {
			err = github.Thread(ctx, "", action, thread, f["body"])
		}
		if err != nil {
			return nil, err
		}
		return map[string]any{"number": number, "thread": thread, "done": action}, nil
	}
	return nil, orchestration.Fail("invalid_argument", "Unknown "+c.provider+" command")
}

func hostedItemRow(task github.Task) map[string]any {
	row := map[string]any{"number": task.Number, "title": task.Title, "state": strings.ToLower(task.State), "url": task.URL, "repo": task.Repo, "updated": task.Updated}
	for key, value := range map[string]string{"author": task.Author, "branch": task.Branch} {
		if value != "" {
			row[key] = value
		}
	}
	for key, values := range map[string][]string{"assignees": task.Assignees, "labels": task.Labels} {
		if len(values) > 0 {
			row[key] = strings.Join(values, ", ")
		}
	}
	return row
}

func (c hostedCommand) list(ctx context.Context, issues bool, f orchestration.Flags) (any, error) {
	filter, state, limit := f["filter"], f["state"], 30
	if filter == "" {
		filter = "assigned"
	}
	if state == "" {
		state = "open"
	}
	filters, states := []string{"assigned", "author", "all"}, []string{"open", "closed", "all"}
	if !issues {
		filters, states = append(filters, "review"), append(states, "merged")
	}
	if !slices.Contains(filters, filter) {
		return nil, orchestration.Fail("invalid_argument", "Choose --filter "+strings.Join(filters, ", "))
	}
	if !slices.Contains(states, state) {
		return nil, orchestration.Fail("invalid_argument", "Choose --state "+strings.Join(states, ", "))
	}
	if f["limit"] != "" {
		n, err := strconv.Atoi(f["limit"])
		if err != nil || n < 1 || n > 100 {
			return nil, orchestration.Fail("invalid_argument", "Limit must be between 1 and 100")
		}
		limit = n
	}
	if c.repo == "" && filter == "all" {
		return nil, orchestration.Fail("invalid_argument", "Pass one repository in --repo or choose another --filter")
	}
	rows := []map[string]any{}
	for page := 1; len(rows) < limit; page++ {
		var tasks []github.Task
		var err error
		if c.lab {
			tasks, err = gitlab.Inbox(ctx, c.repo, filter, f["query"], page, issues, github.IssueFilter{State: state})
		} else {
			tasks, err = github.Inbox(ctx, c.search(issues, filter, state, f["query"]), page, issues)
		}
		if err != nil {
			return nil, err
		}
		for _, task := range tasks[:min(limit-len(rows), len(tasks))] {
			rows = append(rows, hostedItemRow(task))
		}
		if len(tasks) < 30 {
			break
		}
	}
	return rows, nil
}

func (c hostedCommand) search(issues bool, filter, state, text string) string {
	query := []string{"is:pr"}
	if issues {
		query[0] = "is:issue"
	}
	if state != "all" {
		query = append(query, "is:"+state)
	}
	if c.repo != "" {
		query = append(query, "repo:"+c.repo)
	}
	if scope := map[string]string{"assigned": "assignee:@me", "author": "author:@me", "review": "review-requested:@me"}[filter]; scope != "" {
		query = append(query, scope)
	}
	return strings.TrimSpace(strings.Join(query, " ") + " " + text)
}

func (c hostedCommand) read(ctx context.Context, number int, review bool) (map[string]any, error) {
	read := github.ReadItem
	if c.lab {
		read = gitlab.ReadItem
	}
	item, err := read(ctx, c.repo, number, review)
	if err != nil {
		return nil, err
	}
	row := hostedItemRow(item.Task)
	row["description"] = item.Body
	comments := item.Comments
	if comments == nil {
		comments = []github.CommentMessage{}
	}
	row["comments"] = comments
	if item.More {
		row["commentsTruncated"] = true
	}
	if item.Base != "" {
		row["base"] = item.Base
	}
	return row, nil
}

func (c hostedCommand) issue(ctx context.Context, number int) (any, error) {
	row, err := c.read(ctx, number, false)
	if errors.Is(err, github.ErrPullRequest) {
		return nil, orchestration.Fail("invalid_argument", "This number is a pull request. Use pr-show")
	}
	return row, err
}

func (c hostedCommand) details(ctx context.Context, number int) (github.Review, error) {
	key := ":" + strconv.Itoa(number)
	var reviews map[string]github.Review
	var err error
	if c.lab {
		reviews, err = (&gitlab.Client{}).Reviews(ctx, "", c.repo, []string{key})
	} else {
		owner, name, _ := strings.Cut(c.repo, "/")
		reviews, err = (&github.Client{}).Reviews(ctx, "", owner, name, []string{key})
	}
	if err != nil {
		return github.Review{}, err
	}
	review := reviews[key]
	if review.Number != number {
		return review, orchestration.Fail("not_found", "Number "+strconv.Itoa(number)+" was not found in "+c.repo)
	}
	if c.lab {
		pipeline := ""
		if len(review.Checks) > 0 {
			pipeline = review.Checks[0].ID
		}
		err = gitlab.Details(ctx, "", c.repo, &review, pipeline)
	}
	return review, err
}

func (c hostedCommand) review(ctx context.Context, number int) (any, error) {
	review, err := c.details(ctx, number)
	if err != nil {
		return nil, err
	}
	row, err := c.read(ctx, number, true)
	if err != nil {
		return nil, err
	}
	row["state"] = strings.ToLower(review.State)
	row["approvals"] = review.Approvals
	if len(review.Reviewers) > 0 {
		row["reviewers"] = strings.Join(review.Reviewers, ", ")
	}
	checks := []map[string]string{}
	for _, check := range review.Checks {
		entry := map[string]string{"name": check.Name, "status": check.Status, "url": check.URL}
		if check.Run != "" {
			entry["logId"] = check.Run
		}
		checks = append(checks, entry)
	}
	row["checks"] = checks
	threads := []map[string]any{}
	for _, comment := range review.Comments {
		entry := map[string]any{"id": comment.ID, "path": comment.Path, "messages": comment.Messages}
		if comment.Line > 0 {
			entry["line"] = comment.Line
		} else if comment.Line < 0 {
			entry["oldLine"] = -comment.Line
		}
		threads = append(threads, entry)
	}
	row["threads"] = threads
	return row, nil
}

func (c hostedCommand) diff(ctx context.Context, number int, path string) (any, error) {
	files, err := reviewDiff(ctx, c.repo, number, c.lab, "")
	if err != nil {
		return nil, err
	}
	rows := []map[string]string{}
	left := agentDiffLimit
	for _, file := range files {
		if path != "" && file.Path != path && file.Old != path {
			continue
		}
		row := map[string]string{"path": file.Path, "status": file.Status}
		if file.Old != "" && file.Old != file.Path {
			row["oldPath"] = file.Old
		}
		switch {
		case file.Collapsed || file.TooLarge:
			row["omitted"] = "The diff is too long. Open the file in Changes or read it with git"
		case file.Patch == "":
			row["omitted"] = "No text diff is available"
		case len(file.Patch) > left:
			row["omitted"] = "The diff is too long. Read this file with --path or with git"
			if path != "" {
				row["patch"] = strings.ToValidUTF8(file.Patch[:left], "")
				row["omitted"] = "Only the beginning of the diff is shown"
			}
		default:
			row["patch"] = file.Patch
			left -= len(file.Patch)
		}
		rows = append(rows, row)
	}
	if path != "" && len(rows) == 0 {
		return nil, orchestration.Fail("not_found", "This file is not in the diff")
	}
	return rows, nil
}

func (c hostedCommand) log(ctx context.Context, id string) (any, error) {
	if _, err := strconv.ParseUint(id, 10, 64); err != nil {
		return nil, orchestration.Fail("invalid_argument", "Pass the logId of a check from "+c.kind+"-show in --id")
	}
	var text string
	var err error
	switch {
	case c.lab:
		text, err = gitlab.Log(ctx, "", c.repo, id)
	case c.cli && c.repo == c.home:
		text, err = github.Log(ctx, c.project.Path, id)
	default:
		text, err = github.FailedJobs(ctx, "", c.repo, id)
	}
	if err != nil {
		return nil, err
	}
	if len(text) > agentLogLimit {
		text = strings.ToValidUTF8(text[len(text)-agentLogLimit:], "")
	}
	return text, nil
}

func (c hostedCommand) create(ctx context.Context, issue bool, f orchestration.Flags) (any, error) {
	title := strings.TrimSpace(f["title"])
	if title == "" {
		return nil, orchestration.Fail("invalid_argument", "Pass --title")
	}
	if issue {
		save := github.CreateIssue
		if c.lab {
			save = gitlab.CreateIssue
		}
		labels := []string{}
		for label := range strings.SplitSeq(f["labels"], ",") {
			if label = strings.TrimSpace(label); label != "" {
				labels = append(labels, label)
			}
		}
		saved, err := save(ctx, c.repo, github.NewIssue{Title: title, Body: f["body"], Labels: labels})
		if err != nil {
			return nil, err
		}
		return map[string]string{"url": saved.URL}, nil
	}
	create := github.CreateReview
	if c.lab {
		create = gitlab.CreateReview
	}
	dir := c.workspace.Path
	head, err := git(dir, "symbolic-ref", "--short", "HEAD")
	if head = strings.TrimSpace(head); err != nil || head == "" {
		return nil, orchestration.Fail("invalid_request", "Check out a branch first")
	}
	base := strings.TrimSpace(f["base"])
	if base == "" {
		base = strings.TrimPrefix(c.workspace.BaseRef, "origin/")
		if commitHash.MatchString(base) {
			base = ""
		}
	}
	if base == "" || base == head {
		return nil, orchestration.Fail("invalid_argument", "Pass a target branch different from "+head+" in --base")
	}
	local, err := git(dir, "rev-parse", "HEAD")
	if err != nil {
		return nil, err
	}
	pushed, err := git(dir, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/"+head)
	if err != nil || strings.TrimSpace(pushed) != strings.TrimSpace(local) {
		return nil, orchestration.Fail("not_pushed", "Push "+head+" to origin first")
	}
	saved, err := create(ctx, c.repo, github.NewReview{Title: title, Body: f["body"], Base: base, Head: head, Draft: f["draft"] == "true"})
	if err != nil {
		return nil, err
	}
	return map[string]string{"url": saved.URL, "branch": head, "base": base}, nil
}

func (h *Harness) connectedServices(settings AppSettings, thread model.Thread) string {
	w, err := h.db.Workspace(thread.WorkspaceID)
	if err != nil {
		return ""
	}
	p, err := h.db.Project(w.ProjectID)
	if err != nil {
		return ""
	}
	space := settings.Space(p.SpaceID)
	var lines []string
	for _, provider := range []string{"GitHub", "GitLab", "Jira"} {
		if space.Accounts[provider] == "" {
			continue
		}
		service := strings.ToLower(provider)
		lines = append(lines, fmt.Sprintf(`- %s: "$SOVIFF_CLI_COMMAND" %s <command>. Guide: "$SOVIFF_CLI_COMMAND" skills get %s`, provider, service, service))
	}
	if len(lines) == 0 {
		return ""
	}
	return "[Note from Soviff, the app running this chat. It is not part of the user's message.]\nThese services are connected for this project. Read the guide before first use. No other sign-in or token is needed.\n" + strings.Join(lines, "\n") + "\n[End of note]"
}
