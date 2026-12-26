package api

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"slices"
	"strconv"
	"strings"
)

type inboxThreads struct {
	Nodes []struct {
		IsResolved bool
		Resolved   bool
		Resolvable bool
	}
	PageInfo struct{ HasNextPage bool }
}
type inboxNode struct {
	Threads                                         inboxThreads
	HeadPipeline                                    *struct{ ID, Status string }
	HeadRefName, BaseRefName, HeadRefOid, Mergeable string
	IsCrossRepository                               bool
	ReviewRequests                                  struct {
		Nodes []struct {
			RequestedReviewer struct {
				github.Person
				Slug string
			}
		}
	}
	LatestReviews struct {
		Nodes []struct{ Author github.Person }
	}
	Commits struct {
		Nodes []struct {
			Commit struct{ StatusCheckRollup struct{ State string } }
		}
	}
}

func inboxSummaries(ctx context.Context, lab bool, items []github.Task) {
	var query strings.Builder
	query.WriteString("query InboxSummary {")
	for i, t := range items {
		if !hostedPath.MatchString(t.Repo) {
			continue
		}
		if lab {
			fmt.Fprintf(&query, `r%d:project(fullPath:%q){item:mergeRequest(iid:"%d"){headPipeline{id status} threads:discussions(first:50){pageInfo{hasNextPage} nodes{resolvable resolved}}}} `, i, t.Repo, t.Number)
		} else {
			owner, name, _ := strings.Cut(t.Repo, "/")
			fmt.Fprintf(&query, `r%d:repository(owner:%q,name:%q){item:pullRequest(number:%d){headRefName baseRefName headRefOid isCrossRepository mergeable reviewRequests(first:20){nodes{requestedReviewer{... on User{login name avatar_url:avatarUrl} ... on Team{slug}}}} latestReviews(first:20){nodes{author{login avatar_url:avatarUrl}}} commits(last:1){nodes{commit{statusCheckRollup{state}}}} threads:reviewThreads(first:50){pageInfo{hasNextPage} nodes{isResolved}}}} `, i, owner, name, t.Number)
		}
	}
	query.WriteString("}")
	args := []string{"api", "graphql", "-f", "query=" + query.String()}
	var data []byte
	var err error
	if lab {
		data, err = gitlab.Run(ctx, args...)
	} else {
		data, err = github.Run(ctx, "", args...)
	}
	var payload struct {
		Data map[string]struct{ Item *inboxNode }
	}
	if err != nil || json.Unmarshal(data, &payload) != nil {
		return
	}
	for i := range items {
		row := payload.Data["r"+strconv.Itoa(i)].Item
		if row == nil {
			continue
		}
		if row.HeadPipeline != nil {
			items[i].Checks = row.HeadPipeline.Status
			gid := row.HeadPipeline.ID
			if id, err := strconv.Atoi(gid[strings.LastIndex(gid, "/")+1:]); err == nil && id > 0 {
				items[i].PipelineID = id
			}
		}
		if !lab {
			items[i].Branch, items[i].TargetBranch, items[i].HeadSHA = row.HeadRefName, row.BaseRefName, row.HeadRefOid
			items[i].Fork, items[i].Conflicts = row.IsCrossRepository, row.Mergeable == "CONFLICTING"
			for _, request := range row.ReviewRequests.Nodes {
				addReviewer(&items[i], request.RequestedReviewer.Person, request.RequestedReviewer.Slug)
			}
			for _, review := range row.LatestReviews.Nodes {
				addReviewer(&items[i], review.Author, "")
			}
		}
		for _, commit := range row.Commits.Nodes {
			items[i].Checks = commit.Commit.StatusCheckRollup.State
		}
		if row.Threads.Nodes == nil || row.Threads.PageInfo.HasNextPage {
			continue
		}
		count := 0
		for _, thread := range row.Threads.Nodes {
			if lab && thread.Resolvable && !thread.Resolved || !lab && !thread.IsResolved {
				count++
			}
		}
		items[i].OpenThreads = &count
	}
}

func addReviewer(task *github.Task, person github.Person, team string) {
	name := person.Login + team
	if name == "" || name == task.Author || slices.Contains(task.Reviewers, name) {
		return
	}
	task.Reviewers = append(task.Reviewers, name)
	person.AddTo(task)
}
