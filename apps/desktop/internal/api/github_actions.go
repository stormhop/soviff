package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
)

const enqueuePull = `mutation($id:ID!,$sha:GitObjectID!){enqueuePullRequest(input:{pullRequestId:$id,expectedHeadOid:$sha}){mergeQueueEntry{id}}}`
const draftPull = `mutation($id:ID!){convertPullRequestToDraft(input:{pullRequestId:$id}){pullRequest{id isDraft}}}`
const readyPull = `mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{id isDraft}}}`
const addReaction = `mutation($id:ID!,$emoji:ReactionContent!){addReaction(input:{subjectId:$id,content:$emoji}){reaction{content}}}`
const removeReaction = `mutation($id:ID!,$emoji:ReactionContent!){removeReaction(input:{subjectId:$id,content:$emoji}){reaction{content}}}`

func verifyPull(ctx context.Context, repo string, r Request) (pullRequest, error) {
	p, err := pullState(ctx, repo, r.Offset)
	if err != nil {
		return p, err
	}
	if r.ExpectedSHA == "" || p.HeadRefOid != r.ExpectedSHA || r.TargetBranch != "" && p.BaseRefName != r.TargetBranch {
		return p, errors.New("The pull request changed. Refresh and check the new revision.")
	}
	return p, nil
}

func mergePull(ctx context.Context, repo string, r Request) error {
	p, err := verifyPull(ctx, repo, r)
	if err != nil {
		return err
	}
	if r.TargetBranch == "" || !p.canMerge() || !slices.Contains(p.mergeMethods, r.Action) {
		return errors.New("Merge blocked")
	}
	if r.Action == "queue" {
		if p.ID == "" {
			return errors.New("Review unavailable")
		}
		data, err := github.Run(ctx, "", "api", "graphql", "-f", "query="+enqueuePull, "-f", "id="+p.ID, "-f", "sha="+p.HeadRefOid)
		if err != nil {
			return err
		}
		var queue struct {
			Data struct {
				EnqueuePullRequest struct{ MergeQueueEntry struct{ ID string } }
			}
		}
		if json.Unmarshal(data, &queue) != nil || queue.Data.EnqueuePullRequest.MergeQueueEntry.ID == "" {
			return errors.New("GitHub did not confirm the merge queue entry")
		}
		return nil
	}
	fields := map[string]any{"sha": r.ExpectedSHA, "merge_method": r.Action}
	if r.Action != "rebase" {
		if title := strings.TrimSpace(r.Title); title != "" {
			fields["commit_title"] = title
		}
		if message := strings.TrimSpace(r.Text); message != "" {
			fields["commit_message"] = message
		}
	}
	raw, err := github.Send(ctx, "PUT", fmt.Sprintf("repos/%s/pulls/%d/merge", repo, r.Offset), fields)
	if err != nil {
		return err
	}
	var saved struct {
		Merged  bool
		Message string
	}
	if err = json.Unmarshal(raw, &saved); err != nil {
		return err
	}
	if !saved.Merged {
		if saved.Message != "" {
			return errors.New(saved.Message)
		}
		return errors.New("GitHub did not confirm the merge")
	}
	return nil
}

func changePull(ctx context.Context, repo string, r Request) error {
	if r.Action == "react" || r.Action == "unreact" {
		return reactToPull(ctx, repo, r)
	}
	p, err := verifyPull(ctx, repo, r)
	if err != nil {
		return err
	}
	path := fmt.Sprintf("repos/%s/pulls/%d", repo, r.Offset)
	text := strings.TrimSpace(r.Text)
	switch r.Action {
	case "close", "reopen":
		state := "closed"
		if r.Action == "reopen" {
			state = "open"
		}
		if state == "closed" && (p.State != "OPEN" || !p.ViewerCanClose) || state == "open" && (p.State != "CLOSED" || !p.ViewerCanReopen) {
			return errors.New("Review unavailable")
		}
		_, err = github.Send(ctx, "PATCH", path, map[string]any{"state": state})
	case "draft", "ready":
		if p.ID == "" || p.State != "OPEN" || !p.ViewerCanUpdate || p.IsDraft != (r.Action == "ready") {
			return errors.New("Review unavailable")
		}
		query := draftPull
		if p.IsDraft {
			query = readyPull
		}
		_, err = github.Run(ctx, "", "api", "graphql", "-f", "query="+query, "-f", "id="+p.ID)
	case "changes":
		if p.ViewerDidAuthor || p.State != "OPEN" || text == "" {
			return errors.New("Review unavailable")
		}
		_, err = github.Send(ctx, "POST", path+"/reviews", map[string]any{"event": "REQUEST_CHANGES", "commit_id": r.ExpectedSHA, "body": text})
	case "inline":
		if p.State != "OPEN" || text == "" || r.Path == "" || r.ReviewLine == 0 {
			return errors.New("Select a line and write a comment")
		}
		side, line := "RIGHT", r.ReviewLine
		if line < 0 {
			side, line = "LEFT", -line
		}
		_, err = github.Send(ctx, "POST", path+"/comments", map[string]any{"path": r.Path, "commit_id": r.ExpectedSHA, "line": line, "side": side, "body": text})
	default:
		return errors.New("Unknown review action")
	}
	return err
}

func reactToPull(ctx context.Context, repo string, r Request) error {
	if !slices.Contains([]string{"THUMBS_UP", "THUMBS_DOWN", "LAUGH", "HOORAY", "CONFUSED", "HEART", "ROCKET", "EYES"}, r.Text) {
		return errors.New("Invalid reaction")
	}
	p, err := loadPull(ctx, repo, r.Offset)
	if err != nil {
		return err
	}
	id := p.ID
	if r.ID != "" {
		id = ""
		if p.review(repo).Pull.Truncated {
			if err := p.readHistory(ctx, repo); err != nil {
				return err
			}
		}
		for _, comment := range p.review(repo).Comments {
			if slices.ContainsFunc(comment.Messages, func(note github.CommentMessage) bool { return note.ID == r.ID }) {
				id = r.ID
				break
			}
		}
	}
	if id == "" {
		return errors.New("Review unavailable")
	}
	query := addReaction
	if r.Action == "unreact" {
		query = removeReaction
	}
	_, err = github.Run(ctx, "", "api", "graphql", "-f", "query="+query, "-f", "id="+id, "-f", "emoji="+r.Text)
	return err
}

func updatePullPeople(ctx context.Context, repo string, r Request) (github.Task, error) {
	var empty github.Task
	if len(r.IDs) > 30 || r.Action != "reviewer" && r.Action != "assignee" {
		return empty, errors.New("Invalid people selection")
	}
	for _, name := range r.IDs {
		if strings.TrimSpace(name) == "" || strings.ContainsAny(name, "/\r\n\x00") {
			return empty, errors.New("Invalid username")
		}
	}
	p, err := loadPull(ctx, repo, r.Offset)
	if err != nil {
		return empty, err
	}
	if r.Action == "assignee" {
		if !p.ViewerCanAssign {
			return empty, errors.New("Cannot edit assignees")
		}
		_, err = github.Send(ctx, "PATCH", fmt.Sprintf("repos/%s/issues/%d", repo, r.Offset), map[string]any{"assignees": append([]string{}, r.IDs...)})
	} else {
		if p.State != "OPEN" || !p.canWrite && !p.ViewerDidAuthor {
			return empty, errors.New("Cannot edit reviewers")
		}
		var current, add, remove []string
		for _, entry := range p.ReviewRequests.Nodes {
			if user := entry.RequestedReviewer.Login; user != "" {
				current = append(current, user)
				if !slices.Contains(r.IDs, user) {
					remove = append(remove, user)
				}
			}
		}
		for _, user := range r.IDs {
			if !slices.Contains(current, user) {
				add = append(add, user)
			}
		}
		path := fmt.Sprintf("repos/%s/pulls/%d/requested_reviewers", repo, r.Offset)
		if len(add) > 0 {
			_, err = github.Send(ctx, "POST", path, map[string]any{"reviewers": add})
		}
		if err == nil && len(remove) > 0 {
			_, err = github.Send(ctx, "DELETE", path, map[string]any{"reviewers": remove})
		}
	}
	if err != nil {
		return empty, err
	}
	next, err := loadPull(ctx, repo, r.Offset)
	if err != nil {
		return empty, err
	}
	return next.task(repo), nil
}
