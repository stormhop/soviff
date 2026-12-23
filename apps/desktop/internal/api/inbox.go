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

func gitlabInbox(ctx context.Context, repos []string, r Request, page int, issues bool, filter github.IssueFilter) ([]github.Task, error) {
	if len(repos) == 0 {
		return gitlab.Inbox(ctx, "", r.Action, r.Search, page, issues, filter)
	}
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	pages := make([][]github.Task, len(repos))
	slots := make(chan struct{}, 6)
	var wait sync.WaitGroup
	for i, repo := range repos {
		wait.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			rows, err := gitlab.Inbox(ctx, repo, r.Action, r.Search, page, issues, filter)
			if err != nil {
				cancel(err)
			}
			pages[i] = rows
		})
	}
	wait.Wait()
	if err := context.Cause(ctx); err != nil {
		return nil, err
	}
	rows := slices.Concat(pages...)
	slices.SortStableFunc(rows, func(a, b github.Task) int { return strings.Compare(b.Updated, a.Updated) })
	return rows, nil
}

func (a *API) inbox(ctx context.Context, s hostedAccounts, route string, r Request) (any, error) {
	if r.Provider != "GitHub" && r.Provider != "GitLab" {
		return nil, errors.New("Unknown provider")
	}
	s, err := a.accountsForRequest(s, r.Provider, r.Account.SiteID)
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
	issues := route == "hosted/inbox/issues"
	if route == "hosted/inbox" || issues {
		page := max(1, r.Offset)
		var repos []string
		byRepo := map[string]string{}
		if repo != "" {
			repos = append(repos, repo)
		} else {
			for _, id := range r.ProjectIDs {
				path, err := a.hostedProjectRepository(s, r.Provider, id)
				if errors.Is(err, errHostedHost) {
					continue
				}
				if err != nil {
					return nil, err
				}
				if byRepo[path] == "" {
					byRepo[path] = id
					repos = append(repos, path)
				}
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
		} else {
			query := "is:pr"
			if issues {
				query = "is:issue"
			}
			if filter.State != "all" {
				query += " is:" + filter.State
			}
			if filter.Label != "" {
				query += " label:" + strconv.Quote(filter.Label)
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
			rows, err = github.Inbox(ctx, strings.TrimSpace(query+" "+r.Search), page, issues)
		}
		if err != nil {
			return nil, err
		}
		for start := 0; !issues && start < len(rows); start += 10 {
			inboxSummaries(ctx, lab, rows[start:min(start+10, len(rows))])
		}
		if r.ProjectID != "" {
			for i := range rows {
				rows[i].ProjectID = r.ProjectID
			}
		} else if a.Harness != nil {
			projects, err := a.Harness.DB().Projects()
			if err != nil {
				return nil, err
			}
			for _, p := range projects {
				host, path := remoteRepository(p.Path)
				if s.remote(host) == r.Provider && byRepo[path] == "" {
					byRepo[path] = p.ID
				}
			}
			for i := range rows {
				rows[i].ProjectID = byRepo[rows[i].Repo]
			}
		}
		return rows, nil
	}
	if repo == "" || r.Offset < 1 {
		return nil, errors.New("Select a review")
	}
	if route == "hosted/inbox/comments" {
		if lab {
			return gitlab.Comments(ctx, "", repo, "Issue", r.Offset)
		}
		raw, err := github.Run(ctx, "", "api", fmt.Sprintf("repos/%s/issues/%d/comments?per_page=100", repo, r.Offset))
		return json.RawMessage(raw), err
	}
	if route == "hosted/inbox/thread" {
		if lab {
			return true, gitlab.Thread(ctx, "", repo, r.Offset, r.ID, r.Action, r.Text)
		}
		return true, github.Thread(ctx, "", r.Action, r.ID, r.Text)
	}
	if route == "hosted/inbox/diff" {
		return reviewDiff(ctx, repo, r.Offset, lab)
	}
	key := ":" + strconv.Itoa(r.Offset)
	var reviews map[string]github.Review
	if lab {
		reviews, err = a.gitlabClient.Reviews(ctx, "", repo, []string{key})
	} else {
		owner, name, _ := strings.Cut(repo, "/")
		reviews, err = a.githubClient.Reviews(ctx, "", owner, name, []string{key})
	}
	if err != nil {
		return nil, err
	}
	review := reviews[key]
	if review.Number != r.Offset {
		return nil, errors.New("Review unavailable")
	}
	if lab {
		pipeline := ""
		if len(review.Checks) > 0 {
			pipeline = review.Checks[0].ID
		}
		if err = gitlab.Details(ctx, "", repo, &review, pipeline); err != nil {
			return nil, err
		}
	}
	return review, nil
}

type reviewFile struct {
	Path   string `json:"path"`
	Old    string `json:"old"`
	Patch  string `json:"patch"`
	Status string `json:"status"`
}

func reviewDiff(ctx context.Context, repo string, number int, lab bool) ([]reviewFile, error) {
	path := fmt.Sprintf("repos/%s/pulls/%d/files", repo, number)
	if lab {
		path = fmt.Sprintf("projects/%s/merge_requests/%d/diffs", url.PathEscape(repo), number)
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
			Previous                      string `json:"previous_filename"`
			Old                           string `json:"old_path"`
			New                           string `json:"new_path"`
			Added                         bool   `json:"new_file"`
			Deleted                       bool   `json:"deleted_file"`
			Renamed                       bool   `json:"renamed_file"`
		}
		if err = json.Unmarshal(raw, &items); err != nil {
			return nil, err
		}
		for _, f := range items {
			row := reviewFile{f.Filename, f.Previous, f.Patch, f.Status}
			if lab {
				row = reviewFile{f.New, f.Old, f.Diff, "modified"}
				switch {
				case f.Added:
					row.Status = "added"
				case f.Deleted:
					row.Status = "removed"
				case f.Renamed:
					row.Status = "renamed"
				}
			}
			total += len(row.Patch)
			if total > 32<<20 {
				return nil, errors.New("Diff exceeds 32 MiB")
			}
			files = append(files, row)
		}
		if len(items) < 100 {
			break
		}
	}
	return files, nil
}
