package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

var hostedPath = regexp.MustCompile(`^[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)+$`)

func remoteRepository(dir string) (string, string) {
	raw, err := git(dir, "remote", "get-url", "origin")
	if err != nil {
		return "", ""
	}
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(raw, "git@") {
		raw = "ssh://" + strings.Replace(raw, ":", "/", 1)
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", ""
	}
	path := strings.TrimSuffix(strings.Trim(u.Path, "/"), ".git")
	if !hostedPath.MatchString(path) {
		return "", ""
	}
	if u.Scheme == "https" {
		return strings.ToLower(u.Host), path
	}
	return strings.ToLower(u.Hostname()), path
}

func (a *API) saveReview(p model.Project, provider, account string, w model.Workspace, summary *model.HostedReview, title string) (bool, error) {
	defer a.lockSettings()()
	project, err := a.Harness.DB().Project(p.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	settings, err := a.GetSettings()
	if err != nil {
		return false, err
	}
	if project.SpaceID != p.SpaceID || settings.Space(project.SpaceID).Accounts[provider] != account {
		return false, nil
	}
	return true, a.Harness.DB().SetWorkspaceReview(w, summary, title)
}

func (a *API) hostedRoute(ctx context.Context, route string, r Request) (any, error) {
	hostedMu.RLock()
	accounts, loadErr := loadHosted(ctx)
	switch route {
	case "hosted/inbox/edit", "hosted/inbox/inline", "hosted/inbox/merge", "hosted/inbox/pull", "hosted/inbox/pipeline/approve", "hosted/inbox/issue/comment", "hosted/inbox/issue/react", "hosted/base", "hosted/inbox/detail", "hosted/reviews", "hosted/thread", "hosted/inbox/thread", "hosted/create-pr", "hosted/create-issue", "hosted/inbox/approval", "hosted/inbox/card", "hosted/inbox/reaction", "hosted/inbox/people", "hosted/inbox/labels/update", "hosted/inbox/pipeline/create", "hosted/inbox/pipeline/retry":
		defer hostedMu.RUnlock()
	default:
		hostedMu.RUnlock()
	}
	if loadErr != nil {
		return nil, loadErr
	}
	if strings.HasPrefix(route, "hosted/inbox") {
		result, err := a.inbox(ctx, accounts, route, r)
		return result, hostedTaskError(err)
	}
	if route == "hosted/budget" {
		data, err := github.Run(tracker.WithHosted(ctx, accounts.current("GitHub")), "", "api", "rate_limit")
		return json.RawMessage(data), err
	}
	if a.Harness == nil {
		return nil, errors.New("Workspace store unavailable")
	}
	db := a.Harness.DB()
	var w model.Workspace
	var err error
	if r.WorkspaceID != "" {
		w, err = db.Workspace(r.WorkspaceID)
		if err != nil {
			return nil, err
		}
		r.ProjectID = w.ProjectID
	}
	p, err := db.Project(r.ProjectID)
	if err != nil {
		return nil, err
	}
	if accounts, err = a.accountsForProject(accounts, p); err != nil {
		return nil, err
	}
	host, repo := remoteRepository(p.Path)
	provider := accounts.remote(host)
	account := accounts.current(provider)
	ctx = tracker.WithHosted(ctx, account)
	if route == "hosted/source" {
		if account.ID != "" {
			return provider, nil
		}
		if provider == "GitHub" {
			_, err := github.Run(ctx, p.Path, "auth", "status", "--hostname", "github.com")
			if err != nil {
				return "", nil
			}
		}
		if provider == "GitLab" && !gitlab.Connected(ctx, p.Path) {
			return "", nil
		}
		return provider, nil
	}
	if provider == "" {
		if route == "hosted/reviews" {
			return map[string]github.Review{}, nil
		}
		return nil, errors.New("Choose a project with a hosted origin")
	}
	dir := p.Path
	tasks, create := github.Tasks, github.Create
	if provider == "GitLab" {
		tasks, create = gitlab.Tasks, gitlab.Create
	}
	switch route {
	case "hosted/base":
		if r.BaseRef == "" {
			return nil, nil
		}
		owner, name, _ := strings.Cut(repo, "/")
		var found map[string]github.Review
		if provider == "GitLab" {
			found, err = a.gitlabClient.Reviews(ctx, dir, repo, []string{r.BaseRef})
		} else {
			found, err = a.githubClient.Reviews(ctx, dir, owner, name, []string{r.BaseRef})
		}
		if err != nil {
			return nil, err
		}
		review := found[r.BaseRef]
		if review.State != "Open" && review.State != "Draft" {
			return nil, nil
		}
		return review, nil
	case "hosted/link":
		if w.ID == "" || r.Offset < -1 {
			return nil, errors.New("Invalid review number")
		}
		return db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.ReviewOverride = r.Offset; row.Review = nil; return nil })
	case "hosted/tasks":
		rows, err := tasks(ctx, dir, repo, r.Search, max(1, r.Offset))
		for i := range rows {
			rows[i].ProjectID, rows[i].Repo = p.ID, repo
		}
		return rows, err
	case "hosted/create-issue":
		if strings.TrimSpace(r.Title) == "" {
			return nil, errors.New("Enter an issue title")
		}
		return create(ctx, dir, repo, r.Title, r.Text, "", "", false, r.IDs)
	case "hosted/reviews":
		workspaces, err := db.Workspaces(p.ID)
		if err != nil {
			return nil, err
		}
		selectors := map[string]string{}
		branches := []string{}
		for _, ws := range workspaces {
			if !ws.IsArchived && ws.Branch != "" && ws.ReviewOverride >= 0 && slices.Contains(r.IDs, ws.ID) {
				b := ws.Branch
				if ws.ReviewOverride > 0 {
					b = fmt.Sprintf(":%d", ws.ReviewOverride)
				}
				selectors[ws.ID] = b
				if !slices.Contains(branches, b) {
					branches = append(branches, b)
				}
			}
		}
		if len(branches) == 0 {
			return map[string]github.Review{}, nil
		}
		slices.Sort(branches)
		owner, name, _ := strings.Cut(repo, "/")
		var reviews map[string]github.Review
		if provider == "GitLab" {
			reviews, err = a.gitlabClient.Reviews(ctx, dir, repo, branches)
		} else {
			reviews, err = a.githubClient.Reviews(ctx, dir, owner, name, branches, selectors[r.EntityID])
		}
		if err != nil {
			return nil, err
		}
		resolved := map[string]github.Review{}
		for _, ws := range workspaces {
			if !slices.Contains(r.IDs, ws.ID) {
				continue
			}
			review := reviews[selectors[ws.ID]]
			aggregate := review
			if review.Number > 0 {
				if provider == "GitLab" && ws.ID == r.EntityID {
					pipeline := ""
					if len(review.Checks) > 0 {
						pipeline = review.Checks[0].ID
					}
					if err := gitlab.Details(ctx, dir, repo, &review, pipeline); err != nil {
						return nil, err
					}
				}
				resolved[ws.ID] = review
			}
			var summary *model.HostedReview
			if review.Number > 0 {
				summary = &model.HostedReview{Provider: provider, Number: review.Number, State: review.State, IsDraft: review.IsDraft, URL: review.URL}
				for _, c := range aggregate.Checks {
					switch c.Status {
					case "failed":
						summary.Checks.Failed++
						if summary.FailureID == "" {
							run := c.Run
							if run == "" {
								run = c.ID
							}
							summary.FailureID = fmt.Sprintf("%s-%d-%s", provider, summary.Number, run)
						}
					case "passed":
						summary.Checks.Passed++
					default:
						summary.Checks.Pending++
					}
				}
			}
			if (summary == nil && ws.Review == nil) || (summary != nil && ws.Review != nil && *summary == *ws.Review) {
				continue
			}
			current, err := a.saveReview(p, provider, accounts.selected[provider], ws, summary, review.Title)
			if err != nil {
				return nil, err
			}
			if !current {
				return map[string]github.Review{}, nil
			}
		}
		return resolved, nil
	case "hosted/log":
		if provider == "GitLab" {
			return gitlab.Log(ctx, dir, repo, r.ID)
		}
		if account.ID != "" {
			return github.FailedJobs(ctx, dir, repo, r.ID)
		}
		return github.Log(ctx, dir, r.ID)
	case "hosted/thread":
		if provider == "GitLab" {
			return true, gitlab.Thread(ctx, dir, repo, r.Offset, r.ID, r.Action, r.Text)
		}
		return true, github.Thread(ctx, dir, r.Action, r.ID, r.Text)
	case "hosted/generate":
		if w.ID == "" || strings.HasPrefix(r.BaseRef, "-") {
			return nil, errors.New("Choose a base branch")
		}
		base, e := git(w.Path, "rev-parse", "--verify", "--end-of-options", r.BaseRef+"^{commit}")
		if e != nil {
			return nil, e
		}
		span := strings.TrimSpace(base) + "...HEAD"
		changes, e := git(w.Path, "diff", "--no-ext-diff", span, "--")
		if e != nil {
			return nil, e
		}
		commits, e := git(w.Path, "log", "--format=%s", strings.TrimSpace(base)+"..HEAD", "--")
		if e != nil {
			return nil, e
		}
		template := ""
		if r.Always {
			file := filepath.Join(w.Path, ".github/pull_request_template.md")
			if info, e := os.Lstat(file); e == nil && info.Mode().IsRegular() && info.Size() < 64000 {
				b, _ := os.ReadFile(file)
				template = string(b)
			}
		}
		r.Action = "pr-draft"
		r.Prompt = "Return only a JSON object with title and body for the pull request. Do not edit files.\nTemplate:\n" + template + "\nCommits:\n" + commits + "\nDiff:\n" + changes[:min(len(changes), 48000)]
		return a.gitAgentAction(ctx, w.Path, r)
	case "hosted/create-pr":
		if r.Provider != "" && (provider != r.Provider || r.Account.SiteID != account.ID) {
			return nil, errors.New("Active account has changed")
		}
		if w.ID == "" || strings.TrimSpace(r.Title) == "" || r.BaseRef == "" {
			return nil, errors.New("Choose a branch and enter a title")
		}
		done, err := a.beginGitWrite(w.Path)
		if err != nil {
			return nil, err
		}
		defer done()
		ctx = withInteractiveGit(ctx)
		v, err := readCheckoutWithContext(ctx, w.Path, false)
		if err != nil {
			return nil, err
		}
		if v.Branch == r.BaseRef {
			return nil, errors.New("Choose a base branch different from the head")
		}
		if _, err = gitWithContext(ctx, 15*time.Second, w.Path, "check-ref-format", "--branch", r.BaseRef); err != nil {
			return nil, errors.New("Invalid base branch")
		}
		if err = verifyGitAction(r.GitAction, v, false); err != nil {
			return nil, err
		}
		if _, err = pushBranch(ctx, w.Path, v, "origin", v.Branch, r.ExpectedRemoteURLs); err != nil {
			return nil, err
		}
		return create(ctx, w.Path, repo, r.Title, r.Text, r.BaseRef, v.Branch, r.Draft, nil)
	}
	return nil, errors.New("Unknown integration operation")
}
