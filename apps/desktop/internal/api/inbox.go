package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func hostedTaskError(err error) error {
	if err == nil || errors.Is(err, context.Canceled) {
		return err
	}
	if tracker.Unauthorized(err) {
		return withErrorCode("unauthorized", err)
	}
	var syntax *json.SyntaxError
	if errors.As(err, &syntax) || errors.Is(err, io.ErrUnexpectedEOF) {
		return withErrorCode("hosted_invalid_response", errors.New("The service returned an invalid response."))
	}
	var network net.Error
	if errors.As(err, &network) || errors.Is(err, io.EOF) {
		if network != nil && network.Timeout() {
			return withErrorCode("hosted_timeout", errors.New("The service did not respond in time."))
		}
		return withErrorCode("hosted_unreachable", errors.New("Could not connect to the service."))
	}
	return err
}

var errHostedHost = errors.New("Account does not match project host")

func (a *API) hostedProjectRepository(s hostedAccounts, provider, id string) (string, error) {
	if a.Harness == nil {
		return "", errors.New("Workspace store unavailable")
	}
	p, err := a.Harness.DB().Project(id)
	if err != nil {
		return "", err
	}
	host, path := remoteRepository(p.Path)
	if s.remote(host) != provider {
		return "", errHostedHost
	}
	return path, nil
}

const inboxPage = 30

func gitlabInbox(ctx context.Context, repos []string, r Request, page int, issues bool, filter github.IssueFilter) ([]github.Task, error) {
	if !issues && r.Action == "review" && len(repos) > 1 {
		if err := r.MergeRequestFilter.ResolveReviewer(ctx); err != nil {
			return nil, err
		}
	}
	load := func(ctx context.Context, repo string, page, size int) ([]github.Task, error) {
		if !issues {
			search := r.MergeRequestFilter
			search.PerPage = size
			return gitlab.MergeRequests(ctx, repo, r.Action, r.Search, page, search)
		}
		search := filter
		search.PerPage = size
		return gitlab.Inbox(ctx, repo, r.Action, r.Search, page, true, search)
	}
	if len(repos) < 2 {
		return load(ctx, strings.Join(repos, ""), page, inboxPage)
	}
	needed := page * inboxPage
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	pages := make([][]github.Task, len(repos))
	slots := make(chan struct{}, 8)
	var wait sync.WaitGroup
	for i, repo := range repos {
		wait.Go(func() {
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			case <-ctx.Done():
				return
			}
			size := min(needed, 100)
			for part := 1; len(pages[i]) < needed; part++ {
				rows, err := load(ctx, repo, part, size)
				if err != nil {
					cancel(err)
					return
				}
				pages[i] = append(pages[i], rows...)
				if len(rows) < size {
					return
				}
			}
		})
	}
	wait.Wait()
	if err := context.Cause(ctx); err != nil {
		return nil, err
	}
	rows := slices.Concat(pages...)
	order, sort := r.MergeRequestFilter.OrderBy, r.MergeRequestFilter.Sort
	if issues {
		order, sort = filter.OrderBy, filter.Sort
	}
	slices.SortStableFunc(rows, func(a, b github.Task) int {
		left, right := a.Updated, b.Updated
		switch order {
		case "created_at":
			left, right = a.Created, b.Created
		case "title":
			left, right = strings.ToLower(a.Title), strings.ToLower(b.Title)
		}
		if sort == "asc" {
			return strings.Compare(left, right)
		}
		return strings.Compare(right, left)
	})
	return rows[min(needed-inboxPage, len(rows)):min(needed, len(rows))], nil
}

func validateReviewScope(r Request, repo string) error {
	if r.Offset < 1 || repo == "" {
		return withErrorCode("invalid_argument", errors.New("Select a review"))
	}
	if r.Name != "" && r.Name != repo {
		return errors.New("Review repository does not match the selected project")
	}
	return nil
}

func (a *API) inbox(ctx context.Context, s hostedAccounts, route string, r Request) (any, error) {
	if r.Provider != "GitHub" && r.Provider != "GitLab" {
		return nil, errors.New("Unknown provider")
	}
	s, err := a.accountsForRequest(s, r.Provider, r)
	if err != nil {
		return nil, err
	}
	account := s.current(r.Provider)
	ctx = tracker.WithHosted(ctx, account)
	lab := r.Provider == "GitLab"
	repo := r.Name
	if r.ProjectID != "" {
		var err error
		if repo, err = a.hostedProjectRepository(s, r.Provider, r.ProjectID); err != nil {
			return nil, err
		}
	}
	if repo != "" && (!hostedPath.MatchString(repo) || strings.Contains(repo, "..") || strings.Contains("/"+repo+"/", "/./")) {
		return nil, errors.New("Invalid repository")
	}
	if route != "hosted/inbox" && route != "hosted/inbox/users" && route != "hosted/inbox/options" && route != "hosted/inbox/issues" && route != "hosted/inbox/issue/form" && route != "hosted/inbox/issue/create" && route != "hosted/inbox/review/form" && route != "hosted/inbox/review/compare" && (route != "hosted/inbox/labels" || r.Offset != 0) {
		if err := validateReviewScope(r, repo); err != nil {
			return nil, err
		}
	}
	switch route {
	case "hosted/inbox/issue/form", "hosted/inbox/issue/create", "hosted/inbox/labels", "hosted/inbox/review/form", "hosted/inbox/review/compare":
		if repo == "" {
			return nil, withErrorCode("invalid_argument", errors.New("Select a repository"))
		}
	}
	switch route {
	case "hosted/inbox/issue/form":
		if lab {
			return gitlab.ReadIssueForm(ctx, repo)
		}
		return github.ReadIssueForm(ctx, repo)
	case "hosted/inbox/issue/create":
		if strings.TrimSpace(r.NewIssue.Title) == "" {
			return nil, withErrorCode("invalid_argument", errors.New("Enter an issue title"))
		}
		if lab {
			return gitlab.CreateIssue(ctx, repo, r.NewIssue)
		}
		return github.CreateIssue(ctx, repo, r.NewIssue)
	case "hosted/inbox/review/form":
		if lab {
			return gitlab.ReadReviewForm(ctx, repo)
		}
		return github.ReadReviewForm(ctx, repo)
	case "hosted/inbox/review/compare":
		return a.compareReview(ctx, repo, lab, r)
	case "hosted/inbox/edit", "hosted/inbox/inline":
		if !lab {
			return nil, errors.New("Select a GitLab merge request")
		}
		if route == "hosted/inbox/edit" {
			return true, gitlab.EditMergeRequest(ctx, repo, r.Offset, r.ExpectedSHA, r.MergeEdit)
		}
		return true, gitlab.CommentOnLine(ctx, repo, r.Offset, r.ExpectedSHA, r.Position, r.Text)
	case "hosted/inbox/commits":
		return reviewCommits(ctx, repo, r.Offset, lab, max(1, r.CommitPage))
	case "hosted/inbox/file":
		if !lab || r.Path == "" || r.ExpectedSHA == "" {
			return nil, errors.New("Select a GitLab file and revision")
		}
		return gitlab.ExpandedFile(ctx, repo, r.Offset, r.ExpectedSHA, r.Path)
	case "hosted/inbox/diff":
		return reviewDiff(ctx, repo, r.Offset, lab, r.CommitSHA)
	case "hosted/inbox/merge":
		if lab {
			return true, gitlab.Merge(ctx, repo, r.Offset, r.Action, r.ExpectedSHA, r.TargetBranch, r.MergeOptions)
		}
		return true, mergePull(ctx, repo, r)
	case "hosted/inbox/pull":
		if lab {
			return nil, errors.New("Select a GitHub pull request")
		}
		return true, changePull(ctx, repo, r)
	case "hosted/inbox/issue/discussion":
		if lab {
			return gitlab.ReadIssueDiscussion(ctx, repo, r.Offset)
		}
		return github.ReadIssueDiscussion(ctx, repo, r.Offset)
	case "hosted/inbox/issue/react":
		react := github.ReactToIssue
		if lab {
			react = gitlab.ReactToIssue
		}
		return react(ctx, repo, r.Offset, r.ID, r.Action, r.Text)
	case "hosted/inbox/issue/comment":
		text := strings.TrimSpace(r.Text)
		if text == "" {
			return nil, errors.New("Write a comment first")
		}
		if lab {
			return gitlab.AddComment(ctx, repo, r.Offset, false, text)
		}
		return github.AddComment(ctx, repo, r.Offset, text)
	}
	if route == "hosted/inbox/users" {
		if r.Name != "" || len(r.ProjectIDs) > 0 {
			return nil, withErrorCode("invalid_argument", errors.New("Select an account or project"))
		}
		if !lab {
			return searchGitHubUsers(ctx, repo, r.Search)
		}
		return gitlab.SearchUsers(ctx, repo, r.Search)
	}
	if route == "hosted/inbox/options" {
		repos := []string{repo}
		if repo == "" {
			var err error
			if repos, _, err = a.inboxRepositories(s, r); err != nil {
				return nil, err
			}
		}
		return filterOptions(ctx, repos, lab, r.ID, strings.TrimSpace(r.Search))
	}
	pipeline := strings.HasPrefix(route, "hosted/inbox/pipeline")
	approval := route == "hosted/inbox/approval"
	labels := route == "hosted/inbox/labels"
	labelsUpdate := route == "hosted/inbox/labels/update"
	if pipeline || approval || labels || labelsUpdate {
		if labels {
			page := r.LabelPage
			if page < 1 {
				page = 1
			}
			if !lab {
				return githubLabels(ctx, repo, page, r.Search)
			}
			if r.Offset == 0 {
				return gitlab.ProjectLabels(ctx, repo, page, r.Search)
			}
			return gitlab.MergeRequestLabels(ctx, repo, r.Offset, page, r.Search, gitlab.Host(ctx))
		}
		if labelsUpdate && !lab {
			labels, err := updateGitHubLabels(ctx, repo, r.Offset, r.LabelChanges)
			return map[string][]string{"labels": labels}, err
		}
		if labelsUpdate {
			labels, err := gitlab.UpdateMergeRequestLabels(ctx, repo, r.Offset, r.LabelChanges, gitlab.Host(ctx))
			return map[string][]string{"labels": labels}, err
		}
		if approval && !lab {
			return true, changeGitHubApproval(ctx, repo, r.Offset, r.Action, r.ExpectedSHA, r.Text)
		}
		if approval {
			return true, gitlab.ChangeApproval(ctx, repo, r.Offset, r.Action, r.ExpectedSHA)
		}
		if pipeline && !lab {
			return githubPipelineOperation(ctx, route, r, repo)
		}
		if route == "hosted/inbox/pipeline/approve" {
			return nil, errors.New("Select a GitHub workflow run")
		}
		if pipeline {
			return gitlabPipelineOperation(ctx, route, r, repo, gitlab.Host(ctx))
		}
	}
	if route == "hosted/inbox/card" || route == "hosted/inbox/reaction" || route == "hosted/inbox/people" {
		if !lab && route == "hosted/inbox/people" {
			return updatePullPeople(ctx, repo, r)
		}
		if !lab {
			return nil, errors.New("This is available for GitLab merge requests only")
		}
		switch route {
		case "hosted/inbox/reaction":
			if r.EntityID != "" {
				return gitlab.ReactToComment(ctx, repo, r.Offset, r.EntityID, r.Action, r.ID)
			}
			return gitlab.ChangeReaction(ctx, repo, r.Offset, r.Action, r.ID)
		case "hosted/inbox/people":
			return gitlab.ChangePeople(ctx, repo, r.Offset, r.Action, r.IDs)
		}
		return gitlab.ReadMergeCard(ctx, repo, r.Offset)
	}
	issues := route == "hosted/inbox/issues"
	if route == "hosted/inbox" || issues {
		page := max(1, r.Offset)
		var repos []string
		byRepo := map[string]string{}
		if repo != "" {
			repos = append(repos, repo)
		} else {
			var err error
			if repos, byRepo, err = a.inboxRepositories(s, r); err != nil {
				return nil, err
			}
		}
		if len(r.ProjectIDs) > 0 && len(repos) == 0 {
			return []github.Task{}, nil
		}
		var rows []github.Task
		var err error
		filter := github.IssueFilter{State: "open"}
		if issues {
			filter = r.IssueFilter
			if filter.OrderBy == "" {
				filter.OrderBy = "updated_at"
			}
			if filter.Sort == "" {
				filter.Sort = "desc"
			}
			if (filter.OrderBy != "updated_at" && filter.OrderBy != "created_at") || (filter.Sort != "asc" && filter.Sort != "desc") {
				return nil, errors.New("Invalid issue order")
			}
			switch filter.State {
			case "":
				filter.State = "open"
			case "open", "closed", "all":
			default:
				return nil, errors.New("Invalid issue state")
			}
		}
		if lab {
			rows, err = gitlabInbox(ctx, repos, r, page, issues, filter)
		} else if !issues {
			rows, err = githubPullRequests(ctx, repos, r, page)
		} else {
			query := "is:issue"
			if filter.State != "all" {
				query += " is:" + filter.State
			}
			for label := range strings.SplitSeq(filter.Label, ",") {
				if value := strings.TrimSpace(label); value != "" {
					query += " label:" + strconv.Quote(value)
				}
			}
			if filter.Author != "" {
				query += " author:" + strconv.Quote(filter.Author)
			}
			if filter.Milestone != "" {
				query += " milestone:" + strconv.Quote(filter.Milestone)
			}
			if filter.Assignee != "" {
				query += " assignee:" + strconv.Quote(filter.Assignee)
			}
			for _, repo := range repos {
				query += " repo:" + repo
			}
			switch r.Action {
			case "assigned":
				query += " assignee:@me"
			case "review":
				query += " review-requested:@me"
			case "author":
				query += " author:@me"
			case "all":
				if len(repos) == 0 {
					query += " involves:@me"
				}
			}
			rows, err = github.SortedInbox(ctx, strings.TrimSpace(query+" "+r.Search), strings.TrimSuffix(filter.OrderBy, "_at"), filter.Sort, page, true)
		}
		if err != nil {
			return nil, err
		}
		if !issues && len(rows) > 0 {
			var summaries sync.WaitGroup
			slots := make(chan struct{}, 3)
			for start := 0; start < len(rows) && ctx.Err() == nil; start += 10 {
				slots <- struct{}{}
				summaries.Go(func() {
					defer func() { <-slots }()
					inboxSummaries(ctx, lab, rows[start:min(start+10, len(rows))])
				})
			}
			summaries.Wait()
			if err := ctx.Err(); err != nil {
				return nil, err
			}
		}
		if r.ProjectID != "" {
			for i := range rows {
				rows[i].ProjectID = r.ProjectID
			}
		} else if a.Harness != nil && len(rows) > 0 {
			if len(r.ProjectIDs) == 0 {
				projects, err := a.Harness.DB().Projects()
				if err != nil {
					return nil, err
				}
				for _, p := range projects {
					if p.SpaceID != r.SpaceID {
						continue
					}
					host, path := remoteRepository(p.Path)
					if s.remote(host) == r.Provider && byRepo[path] == "" {
						byRepo[path] = p.ID
					}
				}
			}
			for i := range rows {
				rows[i].ProjectID = byRepo[rows[i].Repo]
			}
		}
		return rows, nil
	}
	if route == "hosted/inbox/issue" {
		read := github.ReadItemHeader
		if lab {
			read = gitlab.ReadItemHeader
		}
		item, err := read(ctx, repo, r.Offset, false)
		if err != nil {
			return nil, err
		}
		item.ProjectID, item.Provider, item.Kind, item.ID = r.ProjectID, r.Provider, "Issue", "#"+strconv.Itoa(r.Offset)
		return item.Task, nil
	}
	if route == "hosted/inbox/thread" {
		if lab {
			return true, gitlab.Thread(ctx, "", repo, r.Offset, r.ID, r.Action, r.Text)
		}
		return true, githubThread(ctx, repo, r)
	}
	if lab {
		return gitlab.InboxReview(ctx, repo, r.Offset)
	}
	pull, err := loadPull(ctx, repo, r.Offset)
	if err != nil {
		return nil, err
	}
	if r.FullDiscussion {
		if err := pull.readHistory(ctx, repo); err != nil {
			return nil, err
		}
	}
	return pull.review(repo), nil
}

type reviewFile struct {
	Collapsed bool   `json:"collapsed,omitempty"`
	TooLarge  bool   `json:"tooLarge,omitempty"`
	Limited   bool   `json:"limited,omitempty"`
	Path      string `json:"path"`
	Old       string `json:"old"`
	Patch     string `json:"patch"`
	Status    string `json:"status"`
}

func reviewDiff(ctx context.Context, repo string, number int, lab bool, commit string) ([]reviewFile, error) {
	if commit != "" && !commitHash.MatchString(commit) {
		return nil, errors.New("Invalid commit")
	}
	path := fmt.Sprintf("repos/%s/pulls/%d/files", repo, number)
	if lab {
		path = fmt.Sprintf("projects/%s/merge_requests/%d/diffs", url.PathEscape(repo), number)
	}
	if commit != "" {
		path = fmt.Sprintf("repos/%s/commits/%s", repo, commit)
		if lab {
			path = fmt.Sprintf("projects/%s/repository/commits/%s/diff", url.PathEscape(repo), commit)
		}
	}
	files := []reviewFile{}
	total := 0
	for page := 1; page <= 30; page++ {
		endpoint := fmt.Sprintf("%s?per_page=100&page=%d", path, page)
		var raw []byte
		var err error
		if lab {
			raw, err = gitlab.Run(ctx, "api", endpoint)
		} else {
			raw, err = github.Run(ctx, "", "api", endpoint)
		}
		if err != nil {
			return nil, err
		}
		var items []struct {
			Filename, Patch, Status, Diff string
			Collapsed                     bool   `json:"collapsed"`
			TooLarge                      bool   `json:"too_large"`
			Previous                      string `json:"previous_filename"`
			Old                           string `json:"old_path"`
			New                           string `json:"new_path"`
			Added                         bool   `json:"new_file"`
			Deleted                       bool   `json:"deleted_file"`
			Renamed                       bool   `json:"renamed_file"`
		}
		if commit != "" && !lab {
			var whole struct{ Files json.RawMessage }
			if err = json.Unmarshal(raw, &whole); err != nil {
				return nil, err
			}
			if raw = whole.Files; len(raw) == 0 {
				raw = []byte("[]")
			}
		}
		if err = json.Unmarshal(raw, &items); err != nil {
			return nil, err
		}
		for _, f := range items {
			row := reviewFile{Path: f.Filename, Old: f.Previous, Patch: f.Patch, Status: f.Status}
			if lab {
				row = reviewFile{Path: f.New, Old: f.Old, Patch: f.Diff, Status: "modified", Collapsed: f.Collapsed, TooLarge: f.TooLarge}
				switch {
				case f.Added:
					row.Status = "added"
				case f.Deleted:
					row.Status = "removed"
				case f.Renamed:
					row.Status = "renamed"
				}
			}
			if total+len(row.Patch) > 32<<20 {
				row.Patch = ""
				row.Collapsed = true
			}
			total += len(row.Patch)
			files = append(files, row)
		}
		if len(items) < 100 {
			break
		}
		if page == 30 {
			files[len(files)-1].Limited = true
		}
	}
	return files, nil
}
