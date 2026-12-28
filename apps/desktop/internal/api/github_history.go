package api

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
)

type pullPageInfo struct {
	StartCursor, EndCursor       string
	HasPreviousPage, HasNextPage bool
}

const pullHistory = `query PullHistory($owner:String!,$name:String!,$number:Int!,
	$comments:String,$reviews:String,$threads:String,$withComments:Boolean!,$withReviews:Boolean!,$withThreads:Boolean!){
	repository(owner:$owner,name:$name){pullRequest(number:$number){number headRefOid
	comments(last:100,before:$comments) @include(if:$withComments){` + pullPage + ` nodes{` + pullMessage + `}}
	reviews(last:100,before:$reviews) @include(if:$withReviews){` + pullPage + ` nodes{state ` + pullMessage + `}}
	reviewThreads(last:100,before:$threads) @include(if:$withThreads){` + pullPage + ` nodes{` + pullThread + `}}
}}}`

const pullReplies = `query ThreadReplies($id:ID!,$cursor:String!){node(id:$id){... on PullRequestReviewThread{id
	comments(first:100,after:$cursor){totalCount pageInfo{endCursor hasNextPage} nodes{diffHunk ` + pullMessage + `}}
}}}`

func (p *pullRequest) readHistory(ctx context.Context, repo string) error {
	owner, name, _ := strings.Cut(repo, "/")
	for {
		c, r, t := p.Comments.PageInfo, p.Reviews.PageInfo, p.ReviewThreads.PageInfo
		if !c.HasPreviousPage && !r.HasPreviousPage && !t.HasPreviousPage {
			break
		}
		args := map[string]any{"owner": owner, "name": name, "number": p.Number,
			"withComments": c.HasPreviousPage, "withReviews": r.HasPreviousPage, "withThreads": t.HasPreviousPage,
			"comments": c.StartCursor, "reviews": r.StartCursor, "threads": t.StartCursor}
		data, err := github.Send(ctx, "POST", "graphql", map[string]any{"query": pullHistory, "variables": args})
		if err != nil {
			return err
		}
		var payload struct{ Data struct{ Repository pullRepo } }
		if err = json.Unmarshal(data, &payload); err != nil {
			return err
		}
		prev := payload.Data.Repository.PullRequest
		if prev == nil || prev.Number != p.Number || prev.HeadRefOid != p.HeadRefOid {
			return errors.New("The pull request changed. Refresh and check the new revision.")
		}
		if c.HasPreviousPage {
			p.Comments.Nodes = slices.Concat(prev.Comments.Nodes, p.Comments.Nodes)
			p.Comments.PageInfo = prev.Comments.PageInfo
		}
		if r.HasPreviousPage {
			p.Reviews.Nodes = slices.Concat(prev.Reviews.Nodes, p.Reviews.Nodes)
			p.Reviews.PageInfo = prev.Reviews.PageInfo
		}
		if t.HasPreviousPage {
			p.ReviewThreads.Nodes = slices.Concat(prev.ReviewThreads.Nodes, p.ReviewThreads.Nodes)
			p.ReviewThreads.PageInfo = prev.ReviewThreads.PageInfo
		}
		if c.HasPreviousPage && p.Comments.PageInfo == c || r.HasPreviousPage && p.Reviews.PageInfo == r || t.HasPreviousPage && p.ReviewThreads.PageInfo == t {
			return errors.New("GitHub returned a repeated page")
		}
	}
	for i := range p.ReviewThreads.Nodes {
		thread := &p.ReviewThreads.Nodes[i]
		for thread.Comments.PageInfo.HasNextPage {
			cursor := thread.Comments.PageInfo.EndCursor
			data, err := github.Run(ctx, "", "api", "graphql", "-f", "query="+pullReplies, "-f", "id="+thread.ID, "-f", "cursor="+cursor)
			if err != nil {
				return err
			}
			var payload struct {
				Data struct {
					Node struct {
						ID       string
						Comments pullNotes
					}
				}
			}
			if err = json.Unmarshal(data, &payload); err != nil {
				return err
			}
			next := payload.Data.Node
			if next.ID != thread.ID || next.Comments.PageInfo.HasNextPage && next.Comments.PageInfo.EndCursor == cursor {
				return errors.New("GitHub returned a repeated page")
			}
			thread.Comments.Nodes = append(thread.Comments.Nodes, next.Comments.Nodes...)
			thread.Comments.PageInfo = next.Comments.PageInfo
		}
	}
	return nil
}
