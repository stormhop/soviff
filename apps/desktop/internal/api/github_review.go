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

const pullQuery = `query PullRequest($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){viewerPermission pullRequest(number:$number){
number title body url state isDraft mergeable headRefName baseRefName headRefOid baseRefOid isCrossRepository viewerDidAuthor createdAt updatedAt
milestone{title} author{` + pullPerson + `} assignees(first:20){nodes{` + pullPerson + `}} labels(first:50){nodes{name color}}
reviewRequests(first:30){nodes{requestedReviewer{... on User{login name avatar_url:avatarUrl} ... on Team{slug}}}}
latestReviews(first:50){nodes{state author{` + pullPerson + `}}}
viewerLatestReview{fullDatabaseId state}
headRepository{nameWithOwner}
commits(last:1){nodes{commit{statusCheckRollup{state contexts(first:100){nodes{... on CheckRun{name conclusion detailsUrl} ... on StatusContext{context state targetUrl}}}}}}}
comments(first:100){nodes{id body createdAt author{` + pullPerson + `}}}
reviews(first:50){nodes{id body createdAt author{` + pullPerson + `}}}
reviewThreads(first:100){nodes{id isResolved path line originalLine diffSide comments(first:50){nodes{id body diffHunk createdAt author{` + pullPerson + `}}}}}}}}`

type pullNote struct {
	ID, Body, DiffHunk, CreatedAt string
	Author                        github.Person
}

type pullRequest struct {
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
	ViewerLatestReview *struct{ FullDatabaseID, State string }
	HeadRepository     *struct{ NameWithOwner string }
	Commits            struct {
		Nodes []struct {
			Commit struct {
				StatusCheckRollup *struct {
					State    string
					Contexts struct {
						Nodes []struct{ Name, Conclusion, DetailsURL, Context, State, TargetURL string }
					}
				}
			}
		}
	}
	Comments, Reviews struct{ Nodes []pullNote }
	ReviewThreads     struct {
		Nodes []struct {
			ID, Path, DiffSide string
			Line, OriginalLine int
			IsResolved         bool
			Comments           struct{ Nodes []pullNote }
		}
	}
	canWrite bool
}

func loadPull(ctx context.Context, repo string, number int) (pullRequest, error) {
	owner, name, _ := strings.Cut(repo, "/")
	data, err := github.Run(ctx, "", "api", "graphql", "-f", "owner="+owner, "-f", "name="+name, "-F", "number="+strconv.Itoa(number), "-f", "query="+pullQuery)
	if err != nil {
		return pullRequest{}, err
	}
	var payload struct {
		Data struct {
			Repository *struct {
				ViewerPermission string
				PullRequest      *pullRequest
			}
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
	return pull, nil
}

func (p pullRequest) approval() *github.ReviewApproval {
	approved := p.ViewerLatestReview != nil && p.ViewerLatestReview.State == "APPROVED"
	return &github.ReviewApproval{SHA: p.HeadRefOid, Approved: approved, Allowed: p.State == "OPEN" && !p.ViewerDidAuthor && (!approved || p.canWrite)}
}

func (n pullNote) message() github.CommentMessage {
	return github.CommentMessage{Author: n.Author.Login, Name: n.Author.Name, AvatarURL: n.Author.AvatarURL, Body: n.Body, CreatedAt: n.CreatedAt}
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

func (p pullRequest) review(repo string) github.Review {
	item := p.task(repo)
	review := github.Review{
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
			if strings.Contains(link, "/actions/runs/") {
				continue
			}
			review.Checks = append(review.Checks, github.Check{ID: strconv.Itoa(i), Name: name, Status: actionStatus("completed", status), URL: link})
		}
	}
	at := map[string]string{}
	add := func(comment github.Comment) {
		at[comment.ID] = comment.Messages[0].CreatedAt
		review.Comments = append(review.Comments, comment)
	}
	for _, note := range slices.Concat(p.Comments.Nodes, p.Reviews.Nodes) {
		if strings.TrimSpace(note.Body) != "" {
			add(github.Comment{ID: note.ID, Individual: true, Text: note.Body, Reactions: []string{}, Messages: []github.CommentMessage{note.message()}})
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
		comment := github.Comment{ID: thread.ID, CommentID: first.ID, Path: thread.Path, Line: line, Context: first.DiffHunk, Resolved: thread.IsResolved, Reactions: []string{}}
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

func changeGitHubApproval(ctx context.Context, repo string, number int, action, sha string) error {
	pull, err := loadPull(ctx, repo, number)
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
		_, err = github.Send(ctx, "POST", path, map[string]any{"event": "APPROVE", "commit_id": sha})
		return err
	}
	if _, err := strconv.ParseUint(pull.ViewerLatestReview.FullDatabaseID, 10, 64); err != nil {
		return errors.New("Review unavailable")
	}
	_, err = github.Send(ctx, "PUT", path+"/"+pull.ViewerLatestReview.FullDatabaseID+"/dismissals", map[string]any{"message": "Approval revoked", "event": "DISMISS"})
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
	case "action_required":
		return "manual"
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
	return p.HeadRepository != nil && run.HeadBranch == p.HeadRefName && strings.EqualFold(run.Head.FullName, p.HeadRepository.NameWithOwner)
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

func githubPipelineOperation(ctx context.Context, route string, r Request, repo string) (any, error) {
	pull, err := loadPull(ctx, repo, r.Offset)
	if err != nil {
		return nil, err
	}
	page := max(1, r.PipelinePage)
	if page > 50 {
		return nil, withErrorCode("invalid_argument", errors.New("Pipeline page is outside the supported range"))
	}
	if route == "hosted/inbox/pipelines" {
		query := url.Values{"branch": {pull.HeadRefName}, "per_page": {"20"}, "page": {strconv.Itoa(page)}}
		data, err := github.Run(ctx, "", "api", "repos/"+repo+"/actions/runs?"+query.Encode())
		if err != nil {
			return nil, err
		}
		var found struct {
			Runs []actionRun `json:"workflow_runs"`
		}
		if err := json.Unmarshal(data, &found); err != nil {
			return nil, err
		}
		result := gitlab.PipelinePage{Pipelines: []gitlab.Pipeline{}, HasMore: len(found.Runs) == 20 && page < 50, HeadSHA: pull.HeadRefOid, SourceBranch: pull.HeadRefName, Fork: pull.IsCrossRepository}
		for _, run := range found.Runs {
			if pull.owns(run) {
				result.Pipelines = append(result.Pipelines, run.pipeline(pull.canWrite))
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
		return githubJobs(ctx, repo, run, page, pull.canWrite)
	case "hosted/inbox/pipeline/log":
		return githubJobLog(ctx, repo, run, r.JobID)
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

func githubJobs(ctx context.Context, repo string, run actionRun, page int, canWrite bool) (gitlab.JobPage, error) {
	result := gitlab.JobPage{Jobs: []gitlab.Job{}, Pipeline: run.pipeline(canWrite)}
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
		result.Jobs = append(result.Jobs, gitlab.Job{
			ID: job.ID, Stage: stage, Name: name, Status: actionStatus(job.Status, job.Conclusion), WebURL: job.WebURL,
			StartedAt: job.Started, FinishedAt: job.Completed, Duration: elapsed(job.Started, job.Completed, job.Status),
		})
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
