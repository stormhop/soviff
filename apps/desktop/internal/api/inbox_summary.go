package api

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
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
	Threads      inboxThreads
	HeadPipeline *struct{ Status string }
	Commits      struct {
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
			fmt.Fprintf(&query, `r%d:project(fullPath:%q){item:mergeRequest(iid:"%d"){headPipeline{status} threads:discussions(first:50){pageInfo{hasNextPage} nodes{resolvable resolved}}}} `, i, t.Repo, t.Number)
		} else {
			owner, name, _ := strings.Cut(t.Repo, "/")
			fmt.Fprintf(&query, `r%d:repository(owner:%q,name:%q){item:pullRequest(number:%d){commits(last:1){nodes{commit{statusCheckRollup{state}}}} threads:reviewThreads(first:50){pageInfo{hasNextPage} nodes{isResolved}}}} `, i, owner, name, t.Number)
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
