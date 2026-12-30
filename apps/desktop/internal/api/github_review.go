package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const pullPerson = `login avatar_url:avatarUrl ... on User{name}`

const pullScope = `query PullRequest($owner:String!,$name:String!,$number:Int!){
repository(owner:$owner,name:$name){
viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed viewerDefaultMergeMethod
pullRequest(number:$number){
id number state isDraft mergeable mergeStateStatus reviewDecision headRefName baseRefName headRefOid baseRefOid isCrossRepository viewerDidAuthor
viewerCanClose viewerCanReopen viewerCanUpdate viewerCanAssign viewerCanLabel isMergeQueueEnabled isInMergeQueue
viewerLatestReview{fullDatabaseId state}
headRepository{nameWithOwner}
`
const pullReactions = `reactionGroups{content viewerHasReacted reactors{totalCount}}`
const pullMessage = `id body url createdAt lastEditedAt authorAssociation author{__typename ` + pullPerson + `} ` + pullReactions
const pullPage = `pageInfo{startCursor hasPreviousPage} totalCount`
const pullThread = `id isResolved resolvedBy{login} isOutdated viewerCanReply viewerCanResolve viewerCanUnresolve path line startLine originalLine diffSide comments(first:50){totalCount pageInfo{endCursor hasNextPage} nodes{diffHunk ` + pullMessage + `}}`
const pullQuery = pullScope + `
title body url createdAt updatedAt authorAssociation additions deletions changedFiles totalCommentsCount
headRepositoryOwner{login}
baseRef{branchProtectionRule{requiredStatusCheckContexts}}
milestone{title} author{` + pullPerson + `} assignees(first:20){nodes{` + pullPerson + `}} labels(first:50){nodes{name color}}
reviewRequests(first:30){nodes{requestedReviewer{... on User{login name avatar_url:avatarUrl} ... on Team{slug}}}}
latestReviews(first:50){nodes{state author{` + pullPerson + `}}}
participants(first:30){nodes{` + pullPerson + `}}
closingIssuesReferences(first:30){nodes{number title url state}}
` + pullReactions + `
commits(last:1){totalCount nodes{commit{statusCheckRollup{state contexts(first:100){nodes{
... on CheckRun{name status conclusion detailsUrl isRequired(pullRequestNumber:$number)}
... on StatusContext{context state targetUrl isRequired(pullRequestNumber:$number)}
}}}}}}
timelineItems(last:100,itemTypes:[PULL_REQUEST_COMMIT,READY_FOR_REVIEW_EVENT,CONVERT_TO_DRAFT_EVENT,MERGED_EVENT,CLOSED_EVENT,REOPENED_EVENT,LABELED_EVENT,UNLABELED_EVENT]){
nodes{__typename
... on PullRequestCommit{commit{oid messageHeadline committedDate author{name user{login}}}}
... on ReadyForReviewEvent{createdAt actor{login}}
... on ConvertToDraftEvent{createdAt actor{login}}
... on MergedEvent{createdAt actor{login}}
... on ClosedEvent{createdAt actor{login}}
... on ReopenedEvent{createdAt actor{login}}
... on LabeledEvent{createdAt actor{login} label{name}}
... on UnlabeledEvent{createdAt actor{login} label{name}}
}}
comments(last:100){` + pullPage + ` nodes{` + pullMessage + `}}
reviews(last:100){` + pullPage + ` nodes{state ` + pullMessage + `}}
reviewThreads(last:100){` + pullPage + ` nodes{` + pullThread + `}}
}}}`

type pullReaction struct {
	Content          string
	ViewerHasReacted bool
	Reactors         struct{ TotalCount int }
}

func mapReactions(groups []pullReaction) []github.Reaction {
	var result []github.Reaction
	for _, group := range groups {
		if group.Reactors.TotalCount > 0 {
			result = append(result, github.Reaction{Content: group.Content, Mine: group.ViewerHasReacted, Count: group.Reactors.TotalCount})
		}
	}
	return result
}

type pullNote struct {
	ID, Body, URL, DiffHunk, CreatedAt, LastEditedAt, AuthorAssociation, State string
	Author                                                                     struct {
		github.Person
		Type string `json:"__typename"`
	}
	ReactionGroups []pullReaction
}

type pullNotes struct {
	PageInfo   pullPageInfo
	Nodes      []pullNote
	TotalCount int
}

type pullRepo struct {
	ViewerPermission, ViewerDefaultMergeMethod                 string
	MergeCommitAllowed, SquashMergeAllowed, RebaseMergeAllowed bool
	PullRequest                                                *pullRequest
}

type pullEvent struct {
	Type      string `json:"__typename"`
	Actor     github.Person
	CreatedAt string
	Label     struct{ Name string }
	Commit    struct {
		OID, MessageHeadline, CommittedDate string
		Author                              struct {
			Name string
			User github.Person
		}
	}
}

type pullRequest struct {
	ID, MergeStateStatus, ReviewDecision, AuthorAssociation                           string
	Additions, Deletions, ChangedFiles, TotalCommentsCount                            int
	ViewerCanClose, ViewerCanReopen, ViewerCanUpdate, ViewerCanAssign, ViewerCanLabel bool
	IsMergeQueueEnabled, IsInMergeQueue                                               bool
	BaseRef                                                                           struct {
		BranchProtectionRule struct{ RequiredStatusCheckContexts []string }
	}
	HeadRepositoryOwner                                                    github.Person
	Participants                                                           struct{ Nodes []github.Person }
	ClosingIssuesReferences                                                struct{ Nodes []github.LinkedIssue }
	ReactionGroups                                                         []pullReaction
	TimelineItems                                                          struct{ Nodes []pullEvent }
	mergeMethods                                                           []string
	defaultMethod                                                          string
	Number                                                                 int
	Title, Body, URL, State, Mergeable                                     string
	HeadRefName, BaseRefName, HeadRefOid, BaseRefOid, CreatedAt, UpdatedAt string
	IsDraft, IsCrossRepository, ViewerDidAuthor                            bool
	Milestone                                                              *struct{ Title string }
	Author                                                                 github.Person
	Assignees                                                              struct{ Nodes []github.Person }
	Labels                                                                 struct {
		Nodes []struct{ Name, Color string }
	}
	ReviewRequests struct {
		Nodes []struct {
			RequestedReviewer struct {
				github.Person
				Slug string
			}
		}
	}
	LatestReviews struct {
		Nodes []struct {
			State  string
			Author github.Person
		}
	}
	ViewerLatestReview *struct {
		FullDatabaseID json.Number
		State          string
	}
	HeadRepository *struct{ NameWithOwner string }
	Commits        struct {
		TotalCount int
		Nodes      []struct {
			Commit struct {
				StatusCheckRollup *struct {
					State    string
					Contexts struct {
						Nodes []struct {
							Name, Status, Conclusion, DetailsURL, Context, State, TargetURL string
							IsRequired                                                      bool
						}
					}
				}
			}
		}
	}
	Comments, Reviews pullNotes
	ReviewThreads     struct {
		PageInfo   pullPageInfo
		TotalCount int
		Nodes      []struct {
			ID, Path, DiffSide                                   string
			Line, StartLine, OriginalLine                        int
			IsResolved, IsOutdated                               bool
			ResolvedBy                                           struct{ Login string }
			ViewerCanReply, ViewerCanResolve, ViewerCanUnresolve *bool
			Comments                                             pullNotes
		}
	}
	canWrite bool
}

func loadPull(ctx context.Context, repo string, number int) (pullRequest, error) {
	return fetchPull(ctx, repo, number, pullQuery)
}

func pullState(ctx context.Context, repo string, number int) (pullRequest, error) {
	return fetchPull(ctx, repo, number, pullScope+"}}}")
}

func fetchPull(ctx context.Context, repo string, number int, query string) (pullRequest, error) {
	owner, name, _ := strings.Cut(repo, "/")
	if owner == "" || name == "" || strings.Contains(name, "/") || number < 1 {
		return pullRequest{}, errors.New("Invalid pull request")
	}
	data, err := github.Run(ctx, "", "api", "graphql", "-f", "owner="+owner, "-f", "name="+name, "-F", "number="+strconv.Itoa(number), "-f", "query="+query)
	if err != nil {
		return pullRequest{}, err
	}
	var payload struct {
		Data struct {
			Repository *pullRepo
		}
		Errors []struct{ Message string }
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return pullRequest{}, err
	}
	if len(payload.Errors) > 0 {
		return pullRequest{}, errors.New(payload.Errors[0].Message)
	}
	if payload.Data.Repository == nil || payload.Data.Repository.PullRequest == nil || payload.Data.Repository.PullRequest.Number != number {
		return pullRequest{}, errors.New("Review unavailable")
	}
	pull := *payload.Data.Repository.PullRequest
	pull.canWrite = slices.Contains([]string{"ADMIN", "MAINTAIN", "WRITE"}, payload.Data.Repository.ViewerPermission)
	repository := payload.Data.Repository
	pull.defaultMethod = strings.ToLower(repository.ViewerDefaultMergeMethod)
	if pull.IsMergeQueueEnabled {
		pull.mergeMethods = []string{"queue"}
	} else {
		if repository.MergeCommitAllowed {
			pull.mergeMethods = append(pull.mergeMethods, "merge")
		}
		if repository.SquashMergeAllowed {
			pull.mergeMethods = append(pull.mergeMethods, "squash")
		}
		if repository.RebaseMergeAllowed {
			pull.mergeMethods = append(pull.mergeMethods, "rebase")
		}
	}
	return pull, nil
}

func (p pullRequest) approval() *github.ReviewApproval {
	approved := p.ViewerLatestReview != nil && p.ViewerLatestReview.State == "APPROVED"
	return &github.ReviewApproval{SHA: p.HeadRefOid, Approved: approved, Allowed: p.State == "OPEN" && !p.ViewerDidAuthor && (!approved || p.canWrite)}
}

func (n pullNote) message() github.CommentMessage {
	return github.CommentMessage{
		ID: n.ID, URL: n.URL, Author: n.Author.Login, Name: n.Author.Name, AvatarURL: n.Author.AvatarURL,
		Body: n.Body, CreatedAt: n.CreatedAt, Association: n.AuthorAssociation, Bot: n.Author.Type == "Bot",
		Edited: n.LastEditedAt != "", Reactions: mapReactions(n.ReactionGroups),
	}
}

func (p pullRequest) task(repo string) github.Task {
	item := github.Task{
		Provider: "GitHub", Kind: "PR", Repo: repo, Number: p.Number, ID: "#" + strconv.Itoa(p.Number), Title: p.Title, Body: p.Body, URL: p.URL,
		State: strings.ToLower(p.State), Author: p.Author.Login, Branch: p.HeadRefName, TargetBranch: p.BaseRefName, HeadSHA: p.HeadRefOid,
		Fork: p.IsCrossRepository, Conflicts: p.Mergeable == "CONFLICTING", Created: p.CreatedAt, Updated: p.UpdatedAt,
		Labels: []string{}, LabelColors: map[string]string{},
	}
	if p.IsDraft && p.State == "OPEN" {
		item.State = "Draft"
	}
	if p.Milestone != nil {
		item.Milestone = p.Milestone.Title
	}
	p.Author.AddTo(&item)
	for _, user := range p.Assignees.Nodes {
		item.Assignees = append(item.Assignees, user.Login)
		user.AddTo(&item)
	}
	for _, label := range p.Labels.Nodes {
		item.Labels = append(item.Labels, label.Name)
		item.LabelColors[label.Name] = label.Color
	}
	for _, request := range p.ReviewRequests.Nodes {
		addReviewer(&item, request.RequestedReviewer.Person, request.RequestedReviewer.Slug)
	}
	for _, review := range p.LatestReviews.Nodes {
		addReviewer(&item, review.Author, "")
	}
	return item
}

func (p pullRequest) canMerge() bool {
	if !p.canWrite || p.IsDraft || p.State != "OPEN" || p.IsInMergeQueue || p.Mergeable != "MERGEABLE" ||
		p.ReviewDecision == "CHANGES_REQUESTED" || p.ReviewDecision == "REVIEW_REQUIRED" {
		return false
	}
	switch p.MergeStateStatus {
	case "CLEAN", "HAS_HOOKS", "UNSTABLE":
		return true
	}
	return false
}

func (p pullRequest) detail(item *github.Task) *github.PullDetail {
	meta := &github.PullDetail{
		Owner: p.HeadRepositoryOwner.Login, AuthorAssociation: p.AuthorAssociation,
		Commits: p.Commits.TotalCount, ChangedFiles: p.ChangedFiles, Additions: p.Additions, Deletions: p.Deletions,
		ConversationCount: p.TotalCommentsCount, MergeState: p.MergeStateStatus, Decision: p.ReviewDecision,
		MergeMethods: p.mergeMethods, DefaultMethod: p.defaultMethod, CanMerge: p.canMerge(), InQueue: p.IsInMergeQueue,
		CanWrite: p.canWrite, CanClose: p.ViewerCanClose, CanReopen: p.ViewerCanReopen, CanUpdate: p.ViewerCanUpdate,
		CanAssign: p.ViewerCanAssign, CanLabel: p.ViewerCanLabel, IsAuthor: p.ViewerDidAuthor, ReviewStates: map[string]string{},
		Issues: p.ClosingIssuesReferences.Nodes, Reactions: mapReactions(p.ReactionGroups),
		Truncated: p.Comments.TotalCount > len(p.Comments.Nodes) || p.Reviews.TotalCount > len(p.Reviews.Nodes) || p.ReviewThreads.TotalCount > len(p.ReviewThreads.Nodes),
	}
	if p.HeadRepository != nil {
		meta.HeadRepo = p.HeadRepository.NameWithOwner
	}
	for _, request := range p.ReviewRequests.Nodes {
		if name := request.RequestedReviewer.Login; name != "" {
			meta.Requested = append(meta.Requested, name)
		}
	}
	for _, person := range p.Participants.Nodes {
		person.AddTo(item)
		meta.Participants = append(meta.Participants, person.Login)
	}
	for _, review := range p.LatestReviews.Nodes {
		meta.ReviewStates[review.Author.Login] = review.State
	}
	for _, ev := range p.TimelineItems.Nodes {
		entry := github.PullEvent{Kind: ev.Type, Actor: ev.Actor.Login, At: ev.CreatedAt, Text: ev.Label.Name}
		if ev.Type == "PullRequestCommit" {
			entry.Ref, entry.Text, entry.At = ev.Commit.OID, ev.Commit.MessageHeadline, ev.Commit.CommittedDate
			entry.Actor = ev.Commit.Author.User.Login
			if entry.Actor == "" {
				entry.Actor = ev.Commit.Author.Name
			}
		}
		meta.Events = append(meta.Events, entry)
	}
	return meta
}

func (p pullRequest) review(repo string) github.Review {
	item := p.task(repo)
	review := github.Review{
		Pull:   p.detail(&item),
		Number: p.Number, State: item.State, IsDraft: p.IsDraft, Title: p.Title, URL: p.URL, Branch: p.HeadRefName,
		Reviewers: item.Reviewers, Checks: []github.Check{}, Comments: []github.Comment{}, Approval: p.approval(),
	}
	for _, latest := range p.LatestReviews.Nodes {
		if latest.State == "APPROVED" {
			review.ApprovedBy = append(review.ApprovedBy, latest.Author.Login)
		}
	}
	review.Approvals = len(review.ApprovedBy)
	for _, commit := range p.Commits.Nodes {
		rollup := commit.Commit.StatusCheckRollup
		if rollup == nil {
			continue
		}
		item.Checks = rollup.State
		for i, check := range rollup.Contexts.Nodes {
			name, link, status := check.Name, check.DetailsURL, check.Conclusion
			if name == "" {
				name, link, status = check.Context, check.TargetURL, check.State
			}
			phase := check.Status
			if phase == "" {
				phase = "completed"
			}
			row := github.Check{ID: strconv.Itoa(i), Name: name, Status: actionStatus(phase, status), URL: link, Required: check.IsRequired}
			review.Pull.Checks = append(review.Pull.Checks, row)
			if !strings.Contains(link, "/actions/runs/") {
				review.Checks = append(review.Checks, row)
			}
		}
	}
	if p.State == "OPEN" {
		for _, name := range p.BaseRef.BranchProtectionRule.RequiredStatusCheckContexts {
			if name != "" && !slices.ContainsFunc(review.Pull.Checks, func(check github.Check) bool { return check.Name == name }) {
				review.Pull.Checks = append(review.Pull.Checks, github.Check{ID: "expected:" + name, Name: name, Required: true, Status: "expected"})
			}
		}
	}
	at := map[string]string{}
	add := func(comment github.Comment) {
		at[comment.ID] = comment.Messages[0].CreatedAt
		review.Comments = append(review.Comments, comment)
	}
	for _, note := range slices.Concat(p.Comments.Nodes, p.Reviews.Nodes) {
		if strings.TrimSpace(note.Body) != "" || note.State == "APPROVED" || note.State == "CHANGES_REQUESTED" {
			add(github.Comment{ID: note.ID, ReviewState: note.State, Individual: true, Text: note.Body, Reactions: []string{}, Messages: []github.CommentMessage{note.message()}})
		}
	}
	for _, thread := range p.ReviewThreads.Nodes {
		if len(thread.Comments.Nodes) == 0 {
			continue
		}
		first := thread.Comments.Nodes[0]
		line := thread.Line
		if line == 0 {
			line = thread.OriginalLine
		}
		if thread.DiffSide == "LEFT" {
			line = -line
		}
		if thread.Comments.TotalCount > len(thread.Comments.Nodes) {
			review.Pull.Truncated = true
		}
		allowed := thread.ViewerCanResolve
		if thread.IsResolved {
			allowed = thread.ViewerCanUnresolve
		}
		comment := github.Comment{ID: thread.ID, StartLine: thread.StartLine, CanReply: thread.ViewerCanReply, CanResolve: allowed, Outdated: thread.IsOutdated, CommentID: first.ID, Path: thread.Path, Line: line, Context: first.DiffHunk, Resolved: thread.IsResolved, ResolvedBy: thread.ResolvedBy.Login, Reactions: []string{}}
		text := []string{}
		for _, note := range thread.Comments.Nodes {
			comment.Messages = append(comment.Messages, note.message())
			text = append(text, note.Author.Login+": "+note.Body)
		}
		comment.Text = strings.Join(text, "\n")
		add(comment)
	}
	slices.SortStableFunc(review.Comments, func(a, b github.Comment) int { return strings.Compare(at[a.ID], at[b.ID]) })
	review.Item = &item
	return review
}

func changeGitHubApproval(ctx context.Context, repo string, number int, action, sha, body string) error {
	pull, err := pullState(ctx, repo, number)
	if err != nil {
		return err
	}
	if sha == "" || pull.HeadRefOid != sha {
		return errors.New("The pull request changed. Refresh and check the new revision.")
	}
	state := pull.approval()
	if action != "approve" && action != "unapprove" || !state.Allowed || state.Approved != (action == "unapprove") {
		return errors.New("Approval is unavailable. Check your permissions and the latest review in GitHub.")
	}
	path := fmt.Sprintf("repos/%s/pulls/%d/reviews", repo, number)
	if action == "approve" {
		fields := map[string]any{"event": "APPROVE", "commit_id": sha}
		if text := strings.TrimSpace(body); text != "" {
			fields["body"] = text
		}
		_, err = github.Send(ctx, "POST", path, fields)
		return err
	}
	if _, err := strconv.ParseUint(pull.ViewerLatestReview.FullDatabaseID.String(), 10, 64); err != nil {
		return errors.New("Review unavailable")
	}
	_, err = github.Send(ctx, "PUT", path+"/"+pull.ViewerLatestReview.FullDatabaseID.String()+"/dismissals", map[string]any{"message": "Approval revoked", "event": "DISMISS"})
	return err
}

func githubThread(ctx context.Context, repo string, r Request) error {
	if r.Action != "comment" {
		return github.Thread(ctx, "", r.Action, r.ID, r.Text)
	}
	text := strings.TrimSpace(r.Text)
	if text == "" {
		return errors.New("Write a comment first")
	}
	_, err := github.AddComment(ctx, repo, r.Offset, text)
	return err
}

func githubLabels(ctx context.Context, repo string, page int, search string) (gitlab.MergeRequestLabelsPage, error) {
	result := gitlab.MergeRequestLabelsPage{Labels: []gitlab.MergeRequestLabel{}}
	search = strings.ToLower(strings.TrimSpace(search))
	last := page
	if search != "" {
		page, last = 1, 10
	}
	for ; page <= last; page++ {
		data, err := github.Run(ctx, "", "api", fmt.Sprintf("repos/%s/labels?per_page=100&page=%d", repo, page))
		if err != nil {
			return result, err
		}
		var labels []gitlab.MergeRequestLabel
		if err := json.Unmarshal(data, &labels); err != nil {
			return result, err
		}
		for _, label := range labels {
			if search == "" || strings.Contains(strings.ToLower(label.Name), search) {
				result.Labels = append(result.Labels, label)
			}
		}
		if len(labels) < 100 {
			return result, nil
		}
	}
	result.HasMore = search == ""
	return result, nil
}

func updateGitHubLabels(ctx context.Context, repo string, number int, changes gitlab.LabelChanges) ([]string, error) {
	for _, name := range slices.Concat(changes.Add, changes.Remove) {
		if strings.TrimSpace(name) == "" || strings.ContainsAny(name, "\r\n\x00") || slices.Contains(changes.Add, name) && slices.Contains(changes.Remove, name) {
			return nil, errors.New("Invalid pull request label name")
		}
	}
	path := fmt.Sprintf("repos/%s/issues/%d/labels", repo, number)
	if len(changes.Add) > 0 {
		if _, err := github.Send(ctx, "POST", path, map[string]any{"labels": changes.Add}); err != nil {
			return nil, err
		}
	}
	for _, name := range changes.Remove {
		if _, err := github.Send(ctx, "DELETE", path+"/"+url.PathEscape(name), nil); err != nil {
			return nil, err
		}
	}
	data, err := github.Run(ctx, "", "api", path+"?per_page=100")
	if err != nil {
		return nil, err
	}
	var labels []struct{ Name string }
	if err := json.Unmarshal(data, &labels); err != nil {
		return nil, err
	}
	names := []string{}
	for _, label := range labels {
		names = append(names, label.Name)
	}
	return names, nil
}

func searchGitHubUsers(ctx context.Context, repo, query string) (gitlab.UserSearch, error) {
	result := gitlab.UserSearch{Host: githubHost(ctx), Users: []gitlab.UserSuggestion{}}
	query = strings.ToLower(strings.TrimPrefix(strings.TrimSpace(query), "@"))
	var people []github.Person
	if repo != "" {
		data, err := github.Run(ctx, "", "api", "repos/"+repo+"/assignees?per_page=100")
		if err != nil {
			return result, err
		}
		if err := json.Unmarshal(data, &people); err != nil {
			return result, err
		}
		people = slices.DeleteFunc(people, func(p github.Person) bool { return !strings.Contains(strings.ToLower(p.Login), query) })
	} else if query != "" {
		data, err := github.Run(ctx, "", "api", "search/users?"+url.Values{"q": {query}, "per_page": {"30"}}.Encode())
		if err != nil {
			return result, err
		}
		var found struct{ Items []github.Person }
		if err := json.Unmarshal(data, &found); err != nil {
			return result, err
		}
		people = found.Items
	}
	for _, person := range people {
		if person.Login != "" {
			result.Users = append(result.Users, gitlab.UserSuggestion{Username: person.Login, Name: person.Name, AvatarURL: person.AvatarURL})
		}
	}
	return result, nil
}

func githubHost(ctx context.Context) string {
	if host := tracker.Hosted(ctx).Host; host != "" {
		return host
	}
	return "github.com"
}

func actionStatus(status, conclusion string) string {
	if strings.EqualFold(status, "action_required") || strings.EqualFold(conclusion, "action_required") {
		return "manual"
	}
	if strings.ToLower(status) != "completed" {
		if strings.EqualFold(status, "in_progress") {
			return "running"
		}
		return "pending"
	}
	switch strings.ToLower(conclusion) {
	case "success", "neutral":
		return "success"
	case "skipped":
		return "skipped"
	case "cancelled":
		return "canceled"
	case "", "pending", "expected":
		return "pending"
	}
	return "failed"
}

type actionRun struct {
	ID         int64
	Name       string
	Status     string
	Conclusion string
	HeadSHA    string `json:"head_sha"`
	HeadBranch string `json:"head_branch"`
	WebURL     string `json:"html_url"`
	CreatedAt  string `json:"created_at"`
	UpdatedAt  string `json:"updated_at"`
	StartedAt  string `json:"run_started_at"`
	Event      string
	Pulls      []struct{ Number int } `json:"pull_requests"`
	Actor      struct{ Login string }
	Head       struct {
		FullName string `json:"full_name"`
	} `json:"head_repository"`
}

func (r actionRun) pipeline(canWrite bool) gitlab.Pipeline {
	status := actionStatus(r.Status, r.Conclusion)
	return gitlab.Pipeline{
		ID: r.ID, Name: r.Name, SHA: r.HeadSHA, Ref: r.HeadBranch, Status: status, WebURL: r.WebURL, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		Source: r.Event, Username: r.Actor.Login, Duration: elapsed(r.StartedAt, r.UpdatedAt, r.Status),
		CanRetry: canWrite && (status == "failed" || status == "canceled"),
	}
}

func elapsed(from, to, status string) *float64 {
	start, startErr := time.Parse(time.RFC3339, from)
	end, endErr := time.Parse(time.RFC3339, to)
	if startErr != nil || endErr != nil || status != "completed" || end.Before(start) {
		return nil
	}
	seconds := end.Sub(start).Seconds()
	return &seconds
}

func (p pullRequest) owns(run actionRun) bool {
	return p.HeadRepository != nil && p.HeadRepository.NameWithOwner != "" && run.HeadBranch == p.HeadRefName &&
		strings.EqualFold(run.Head.FullName, p.HeadRepository.NameWithOwner) &&
		(len(run.Pulls) == 0 || slices.ContainsFunc(run.Pulls, func(pr struct{ Number int }) bool { return pr.Number == p.Number }))
}

func (p pullRequest) workflow(run actionRun) gitlab.Pipeline {
	result := run.pipeline(p.canWrite)
	result.NeedsApproval = p.State == "OPEN" && p.IsCrossRepository && run.Event == "pull_request" &&
		result.Status == "manual" && run.HeadSHA == p.HeadRefOid && p.owns(run)
	result.CanApprove = result.NeedsApproval && p.canWrite
	return result
}

func githubRun(ctx context.Context, repo string, pull pullRequest, id int64, sha string) (actionRun, error) {
	data, err := github.Run(ctx, "", "api", fmt.Sprintf("repos/%s/actions/runs/%d", repo, id))
	if err != nil {
		return actionRun{}, err
	}
	var run actionRun
	if err := json.Unmarshal(data, &run); err != nil {
		return actionRun{}, err
	}
	if run.ID != id || run.HeadSHA != sha || !pull.owns(run) {
		return actionRun{}, errors.New("This run does not belong to the pull request")
	}
	return run, nil
}

func actionRuns(ctx context.Context, repo string, query url.Values) ([]actionRun, error) {
	data, err := github.Run(ctx, "", "api", "repos/"+repo+"/actions/runs?"+query.Encode())
	if err != nil {
		return nil, err
	}
	var found struct {
		Runs []actionRun `json:"workflow_runs"`
	}
	if err = json.Unmarshal(data, &found); err != nil {
		return nil, err
	}
	return found.Runs, nil
}

func githubPipelineOperation(ctx context.Context, route string, r Request, repo string) (any, error) {
	pull, err := pullState(ctx, repo, r.Offset)
	if err != nil {
		return nil, err
	}
	page := max(1, r.PipelinePage)
	if page > 50 {
		return nil, withErrorCode("invalid_argument", errors.New("Pipeline page is outside the supported range"))
	}
	if route == "hosted/inbox/pipelines" {
		query := url.Values{"branch": {pull.HeadRefName}, "per_page": {"20"}, "page": {strconv.Itoa(page)}}
		runs, err := actionRuns(ctx, repo, query)
		if err != nil {
			return nil, err
		}
		result := gitlab.PipelinePage{Pipelines: []gitlab.Pipeline{}, HasMore: len(runs) == 20 && page < 50, HeadSHA: pull.HeadRefOid, SourceBranch: pull.HeadRefName, Fork: pull.IsCrossRepository}
		if page == 1 && pull.IsCrossRepository && pull.State == "OPEN" && pull.HeadRefOid != "" && len(runs) >= 20 {
			pending, err := actionRuns(ctx, repo, url.Values{"head_sha": {pull.HeadRefOid}, "status": {"action_required"}, "event": {"pull_request"}, "per_page": {"100"}})
			if err != nil && ctx.Err() != nil {
				return nil, ctx.Err()
			}
			for _, run := range pending {
				if pull.workflow(run).NeedsApproval {
					runs = append(runs, run)
				}
			}
		}
		seen := map[int64]bool{}
		for _, run := range runs {
			if !seen[run.ID] && pull.owns(run) {
				seen[run.ID] = true
				result.Pipelines = append(result.Pipelines, pull.workflow(run))
			}
		}
		return result, nil
	}
	if r.PipelineID < 1 || r.ExpectedSHA == "" {
		return nil, withErrorCode("invalid_argument", errors.New("Select a workflow run and refresh its details"))
	}
	run, err := githubRun(ctx, repo, pull, r.PipelineID, r.ExpectedSHA)
	if err != nil {
		return nil, err
	}
	switch route {
	case "hosted/inbox/pipeline/jobs":
		return githubJobs(ctx, repo, run, page, pull)
	case "hosted/inbox/pipeline/log":
		return githubJobLog(ctx, repo, run, r.JobID)
	case "hosted/inbox/pipeline/approve":
		current := pull.workflow(run)
		if !current.CanApprove || r.TargetBranch == "" || r.TargetBranch != pull.BaseRefName {
			return nil, errors.New("Workflow approval is unavailable for this revision")
		}
		if _, err := github.Send(ctx, "POST", fmt.Sprintf("repos/%s/actions/runs/%d/approve", repo, run.ID), nil); err != nil {
			return nil, err
		}
		current.Status, current.CanApprove, current.NeedsApproval = "pending", false, false
		return current, nil
	case "hosted/inbox/pipeline/retry":
		current := run.pipeline(pull.canWrite)
		if !current.CanRetry {
			return nil, errors.New("Only failed or canceled runs can be retried")
		}
		if _, err := github.Send(ctx, "POST", fmt.Sprintf("repos/%s/actions/runs/%d/rerun-failed-jobs", repo, run.ID), nil); err != nil {
			return nil, err
		}
		current.Status, current.CanRetry, current.Duration = "pending", false, nil
		return current, nil
	}
	return nil, withErrorCode("invalid_argument", errors.New("Start new runs in GitHub"))
}

func githubJobs(ctx context.Context, repo string, run actionRun, page int, pull pullRequest) (gitlab.JobPage, error) {
	result := gitlab.JobPage{Jobs: []gitlab.Job{}, Pipeline: pull.workflow(run)}
	data, err := github.Run(ctx, "", "api", fmt.Sprintf("repos/%s/actions/runs/%d/jobs?per_page=100&page=%d", repo, run.ID, page))
	if err != nil {
		return result, err
	}
	var found struct {
		Jobs []struct {
			ID         int64
			Name       string
			Status     string
			Conclusion string
			WebURL     string `json:"html_url"`
			Started    string `json:"started_at"`
			Completed  string `json:"completed_at"`
			Steps      []struct {
				Name, Status, Conclusion string
				Started                  string `json:"started_at"`
				Completed                string `json:"completed_at"`
			}
		}
	}
	if err := json.Unmarshal(data, &found); err != nil {
		return result, err
	}
	for _, job := range found.Jobs {
		stage, name, nested := strings.Cut(job.Name, " / ")
		if !nested {
			stage, name = run.Name, job.Name
		}
		row := gitlab.Job{
			ID: job.ID, Stage: stage, Name: name, Status: actionStatus(job.Status, job.Conclusion), WebURL: job.WebURL,
			StartedAt: job.Started, FinishedAt: job.Completed, Duration: elapsed(job.Started, job.Completed, job.Status),
		}
		for _, step := range job.Steps {
			row.Steps = append(row.Steps, gitlab.JobStep{
				Name: step.Name, Status: actionStatus(step.Status, step.Conclusion), Duration: elapsed(step.Started, step.Completed, step.Status),
			})
		}
		result.Jobs = append(result.Jobs, row)
	}
	result.HasMore = len(found.Jobs) == 100
	return result, nil
}

func githubJobLog(ctx context.Context, repo string, run actionRun, id int64) (any, error) {
	if id < 1 {
		return nil, withErrorCode("invalid_argument", errors.New("Select a job from a workflow run"))
	}
	data, err := github.Run(ctx, "", "api", fmt.Sprintf("repos/%s/actions/jobs/%d", repo, id))
	if err != nil {
		return nil, err
	}
	var job struct {
		RunID  int64 `json:"run_id"`
		Status string
	}
	if err := json.Unmarshal(data, &job); err != nil {
		return nil, err
	}
	if job.RunID != run.ID {
		return nil, errors.New("This job does not belong to the selected run")
	}
	if job.Status != "completed" {
		return map[string]any{"text": "", "truncated": false}, nil
	}
	path := fmt.Sprintf("repos/%s/actions/jobs/%d/logs", repo, id)
	var raw []byte
	truncated := false
	if account := tracker.Hosted(ctx); account.ID != "" {
		raw, truncated, err = account.RequestTail(ctx, path, gitlab.PipelineLogTailLimit)
	} else if raw, err = github.Run(ctx, "", "api", path); len(raw) > gitlab.PipelineLogTailLimit {
		raw, truncated = raw[len(raw)-gitlab.PipelineLogTailLimit:], true
	}
	if err != nil {
		return nil, err
	}
	return map[string]any{"text": strings.ToValidUTF8(string(raw), ""), "truncated": truncated}, nil
}

func githubPullRequests(ctx context.Context, repos []string, r Request, page int) ([]github.Task, error) {
	filter := r.MergeRequestFilter
	if number, err := strconv.Atoi(strings.TrimPrefix(strings.TrimSpace(r.Search), "#")); err == nil && number > 0 && strings.HasPrefix(strings.TrimSpace(r.Search), "#") && len(repos) > 0 {
		return githubPullsByNumber(ctx, repos, number, page)
	}
	query := "is:pr"
	switch filter.State {
	case "", "open", "opened":
		query += " is:open"
	case "merged":
		query += " is:merged"
	case "closed":
		query += " is:closed is:unmerged"
	case "all":
	default:
		return nil, errors.New("Invalid pull request state")
	}
	if filter.Draft != nil {
		query += " draft:" + strconv.FormatBool(*filter.Draft)
	}
	person := false
	for _, field := range [][2]string{{"author", filter.Author}, {"assignee", filter.Assignee}, {"review-requested", filter.Reviewer}} {
		if value := strings.TrimPrefix(strings.TrimSpace(field[1]), "@"); value != "" {
			person = true
			query += " " + field[0] + ":" + quoteTerm(value)
		}
	}
	for label := range strings.SplitSeq(filter.Labels, ",") {
		if label = strings.TrimSpace(label); label != "" {
			query += " label:" + quoteTerm(label)
		}
	}
	for _, field := range [][2]string{{"milestone", filter.Milestone}, {"head", filter.SourceBranch}, {"base", filter.TargetBranch}} {
		if field[1] != "" {
			query += " " + field[0] + ":" + quoteTerm(field[1])
		}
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
	default:
		if len(repos) == 0 && !person {
			query += " involves:@me"
		}
	}
	sort, order := "updated", "desc"
	if filter.OrderBy == "created_at" {
		sort = "created"
	}
	if filter.Sort == "asc" {
		order = "asc"
	}
	return github.SortedInbox(ctx, strings.TrimSpace(query+" "+r.Search), sort, order, page, false)
}

func quoteTerm(value string) string {
	return `"` + strings.ReplaceAll(value, `"`, "") + `"`
}

func githubPullsByNumber(ctx context.Context, repos []string, number, page int) ([]github.Task, error) {
	rows := make([]*github.Task, len(repos))
	if page > 1 {
		return []github.Task{}, nil
	}
	var wait sync.WaitGroup
	slots := make(chan struct{}, 4)
	for i, repo := range repos {
		wait.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			if pull, err := loadPull(ctx, repo, number); err == nil {
				task := pull.task(repo)
				rows[i] = &task
			}
		})
	}
	wait.Wait()
	found := []github.Task{}
	for _, row := range rows {
		if row != nil {
			found = append(found, *row)
		}
	}
	return found, ctx.Err()
}
