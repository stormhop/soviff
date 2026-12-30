package api

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
)

func localBase(ctx context.Context, dir, branch string) (string, error) {
	if branch == "" || strings.HasPrefix(branch, "-") {
		return "", errors.New("Choose a base branch")
	}
	var last error
	for _, ref := range []string{"refs/remotes/origin/" + branch, branch} {
		out, err := gitWithContext(ctx, 15*time.Second, dir, "rev-parse", "--verify", "--quiet", "--end-of-options", ref+"^{commit}")
		if err == nil {
			return strings.TrimSpace(out), nil
		}
		last = err
	}
	if ctx.Err() != nil {
		return "", last
	}
	return "", errors.New("This branch is not in the local repository. Fetch origin and try again")
}

func compareCheckout(ctx context.Context, dir, base string) (github.Comparison, error) {
	out := github.Comparison{Commits: []github.ComparedCommit{}}
	from, err := localBase(ctx, dir, base)
	if err != nil {
		return out, err
	}
	run := func(args ...string) (string, error) { return gitWithContext(ctx, 15*time.Second, dir, args...) }
	count, err := run("rev-list", "--count", from+"..HEAD", "--")
	if err != nil {
		return out, err
	}
	out.Total, _ = strconv.Atoi(strings.TrimSpace(count))
	log, err := run("log", "-100", "--format=%H%x1f%an%x1f%aI%x1f%B%x1e", from+"..HEAD", "--")
	if err != nil {
		return out, err
	}
	for entry := range strings.SplitSeq(log, "\x1e") {
		parts := strings.SplitN(strings.TrimSpace(entry), "\x1f", 4)
		if len(parts) == 4 {
			out.Commits = append(out.Commits, github.ComparedCommit{SHA: parts[0], Author: parts[1], Date: parts[2], Message: strings.TrimSpace(parts[3])})
		}
	}
	names, err := run("diff", "--no-ext-diff", "--name-only", "-z", from+"...HEAD", "--")
	if err != nil {
		return out, err
	}
	out.Files = strings.Count(names, "\x00")
	return out, nil
}

func (a *API) compareReview(ctx context.Context, repo string, lab bool, r Request) (github.Comparison, error) {
	base, head := r.NewReview.Base, r.NewReview.Head
	if base == "" || head == "" {
		return github.Comparison{}, errors.New("Choose a branch")
	}
	dir := ""
	if r.WorkspaceID != "" {
		workspace, err := a.Harness.DB().Workspace(r.WorkspaceID)
		if err != nil {
			return github.Comparison{}, err
		}
		if workspace.ProjectID != r.ProjectID {
			return github.Comparison{}, errors.New("Workspace belongs to another project")
		}
		dir = workspace.Path
	}
	var result github.Comparison
	var existing *github.CreatedReview
	var err error
	var wait sync.WaitGroup
	wait.Go(func() {
		switch {
		case dir != "":
			result, err = compareCheckout(ctx, dir, base)
		case lab:
			result, err = gitlab.Compare(ctx, repo, base, head)
		default:
			result, err = github.Compare(ctx, repo, base, head)
		}
	})
	wait.Go(func() {
		if lab {
			existing, _ = gitlab.OpenReview(ctx, repo, base, head)
		} else {
			existing, _ = github.OpenReview(ctx, repo, base, head)
		}
	})
	wait.Wait()
	result.Existing = existing
	return result, err
}
