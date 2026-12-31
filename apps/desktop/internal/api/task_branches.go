package api

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"path"
	"regexp"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

var leadingIssueKey = regexp.MustCompile(`^(?:https?://\S+/browse/)?([A-Z][A-Z0-9_]+-[0-9]+)\b`)

type taskBranchList struct {
	Branches []string `json:"branches"`
	Default  string   `json:"default"`
	Error    string   `json:"error,omitempty"`
}

type branchNaming struct {
	typed    string
	fallback string
	slug     string
	prefix   string
}

func (n branchNaming) name(own, base string) (string, bool) {
	name := cmp.Or(strings.TrimSpace(own), strings.TrimSpace(n.typed))
	if name != "" && !strings.HasSuffix(name, "/") {
		return name, true
	}
	if name == "" && n.fallback != "" {
		return n.fallback, false
	}
	if name == "" {
		name = n.prefix
		if folder := path.Dir(base); strings.ContainsAny(folder, "0123456789") {
			name = folder + "/"
		}
	}
	return name + n.slug, false
}

func (h *Harness) taskNaming(req Request) branchNaming {
	slug := ""
	if req.Issue != nil {
		slug = req.Issue.Key
	}
	for _, text := range []string{req.Name, req.Prompt} {
		if match := leadingIssueKey.FindStringSubmatch(strings.TrimSpace(text)); slug == "" && match != nil {
			slug = match[1]
		}
	}
	slug = cmp.Or(slug, taskBranchSlug(taskName(req)), "task")
	return branchNaming{typed: req.BranchName, slug: slug, prefix: cmp.Or(h.currentAppSettings().BranchPrefix, "feature/")}
}

func repositoryBranches(ctx context.Context, repo string) ([]string, error) {
	raw, err := gitWithContext(ctx, 15*time.Second, repo, "for-each-ref", "--sort=refname", "--sort=-committerdate", "--format=%(refname)", "refs/heads", "refs/remotes/origin")
	if err != nil {
		return nil, err
	}
	names := []string{}
	seen := map[string]bool{"": true}
	for ref := range strings.Lines(raw) {
		ref = strings.TrimSpace(ref)
		if ref == "refs/remotes/origin/HEAD" {
			continue
		}
		name := strings.TrimPrefix(strings.TrimPrefix(ref, "refs/heads/"), "refs/remotes/origin/")
		if !seen[name] {
			seen[name] = true
			names = append(names, name)
		}
	}
	return names, nil
}

func defaultTaskBase(p model.Project) (string, error) {
	base, err := workspaces.WorktreeBase(p, model.Workspace{}, func(args ...string) (string, error) {
		out, err := git(p.Path, args...)
		return strings.TrimSpace(out), err
	})
	return strings.TrimPrefix(base, "origin/"), err
}

func resolveTaskBase(repo, name string) (string, error) {
	missing := errors.New("This repository has no such branch")
	name = strings.TrimPrefix(name, "origin/")
	if name == "" || strings.HasPrefix(name, "-") {
		return "", missing
	}
	local, localErr := commitRef(repo, "refs/heads/"+name)
	remote, remoteErr := commitRef(repo, "refs/remotes/origin/"+name)
	switch {
	case localErr != nil && remoteErr != nil:
		return "", missing
	case remoteErr != nil:
		return name, nil
	case localErr != nil || local == remote:
		return "origin/" + name, nil
	}
	if _, err := git(repo, "merge-base", "--is-ancestor", remote, local); err == nil {
		return name, nil
	}
	return "origin/" + name, nil
}

func (h *Harness) taskBranches(ctx context.Context, req Request) (taskBranchList, error) {
	var list taskBranchList
	p, err := h.db.Project(req.ProjectID)
	if err != nil || p.Kind != "git" || p.Task != nil {
		return list, errors.New("Select a Git project")
	}
	if req.Refresh {
		if _, err := git(p.Path, "remote", "get-url", "origin"); err == nil {
			_, err = gitCommand(ctx, time.Minute, p.Path, nil, networkGitExtraEnv(ctx, p.Path),
				"fetch", "--prune", "--no-write-fetch-head", "--no-tags", "--no-recurse-submodules", "--", "origin")
			if err != nil {
				list.Error = friendlyRemoteError(err).Error()
			}
		}
	}
	if list.Branches, err = repositoryBranches(ctx, p.Path); err != nil {
		return list, err
	}
	list.Default, err = defaultTaskBase(p)
	return list, err
}

func refreshTaskBase(ctx context.Context, repo string, w model.Workspace) {
	branch, remote := strings.CutPrefix(w.BaseRef, "origin/")
	if w.CreationSource != "task" || !remote {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	_ = fetchRemoteBranch(ctx, repo, "origin", branch)
}

func branchTaken(names map[string]bool, branch string) bool {
	if names[branch] {
		return true
	}
	for name := range names {
		if strings.HasPrefix(name, branch+"/") || strings.HasPrefix(branch, name+"/") {
			return true
		}
	}
	return false
}

func (h *Harness) planTaskBranches(planned []plannedMember, naming branchNaming) error {
	names := make([]map[string]bool, len(planned))
	numbered := []int{}
	for i := range planned {
		item := &planned[i]
		if item.attached {
			item.branch = item.workspace.Branch
			continue
		}
		repo := item.project.Path
		if item.requestedBase != "" {
			item.base, item.problem = resolveTaskBase(repo, item.requestedBase)
			item.baseName = strings.TrimPrefix(item.requestedBase, "origin/")
		} else {
			item.baseName, item.problem = defaultTaskBase(item.project)
		}
		var typed bool
		item.branch, typed = naming.name(item.requestedBranch, item.baseName)
		if valid, err := git(repo, "check-ref-format", "--branch", item.branch); err != nil || strings.TrimSpace(valid) != item.branch {
			item.problem = cmp.Or(item.problem, errors.New("Invalid branch name"))
			continue
		}
		known, err := repositoryBranches(h.ctx, repo)
		if err != nil {
			return err
		}
		rows, err := h.db.Workspaces(item.project.ID)
		if err != nil {
			return err
		}
		names[i] = map[string]bool{}
		for _, name := range known {
			names[i][name] = true
		}
		for _, w := range rows {
			if w.Branch != "" {
				names[i][w.Branch] = true
			}
		}
		if !typed {
			numbered = append(numbered, i)
		} else if branchTaken(names[i], item.branch) {
			item.problem = cmp.Or(item.problem, errors.New("This branch name is already taken"))
		}
	}
	for n := 1; n < 1000; n++ {
		suffix := ""
		if n > 1 {
			suffix = fmt.Sprintf("-%d", n)
		}
		free := true
		for _, i := range numbered {
			free = free && !branchTaken(names[i], planned[i].branch+suffix)
		}
		if free {
			for _, i := range numbered {
				planned[i].branch += suffix
			}
			return nil
		}
	}
	return errors.New("Could not find an available branch name")
}

func taskPlanProblem(planned []plannedMember) error {
	for _, item := range planned {
		if item.problem != nil {
			return fmt.Errorf("%s: %w", item.project.DisplayName, item.problem)
		}
	}
	return nil
}

func sharedTaskBase(planned []plannedMember) string {
	base := ""
	for _, item := range planned {
		if item.attached {
			continue
		}
		if item.requestedBase == "" || base != "" && base != item.requestedBase {
			return ""
		}
		base = item.requestedBase
	}
	return base
}
