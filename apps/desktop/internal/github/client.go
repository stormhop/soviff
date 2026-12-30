package github

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"io"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type Client struct{ cache tracker.ReviewCache }
type Check struct {
	Required bool   `json:"required,omitempty"`
	ID       string `json:"id"`
	Name     string `json:"name"`
	Status   string `json:"status"`
	URL      string `json:"url"`
	Run      string `json:"run"`
}
type Comment struct {
	ReviewState string           `json:"reviewState,omitempty"`
	Outdated    bool             `json:"outdated,omitempty"`
	CanReply    *bool            `json:"canReply,omitempty"`
	CanResolve  *bool            `json:"canResolve,omitempty"`
	StartLine   int              `json:"startLine,omitempty"`
	Individual  bool             `json:"individual,omitempty"`
	Resolved    bool             `json:"resolved,omitempty"`
	ResolvedBy  string           `json:"resolvedBy,omitempty"`
	ResolvedAt  string           `json:"resolvedAt,omitempty"`
	ID          string           `json:"id"`
	CommentID   string           `json:"commentId"`
	Path        string           `json:"path"`
	Context     string           `json:"context"`
	Text        string           `json:"text"`
	Reactions   []string         `json:"reactions"`
	Messages    []CommentMessage `json:"messages,omitempty"`
	Line        int              `json:"line,omitempty"`
}
type CommentMessage struct {
	ID          string          `json:"id,omitempty"`
	URL         string          `json:"url,omitempty"`
	Association string          `json:"association,omitempty"`
	Bot         bool            `json:"bot,omitempty"`
	Edited      bool            `json:"edited,omitempty"`
	Reactions   []Reaction      `json:"reactions,omitempty"`
	Awards      *[]ItemReaction `json:"awards,omitempty"`
	Role        string          `json:"role,omitempty"`
	Name        string          `json:"name,omitempty"`
	AvatarURL   string          `json:"avatarUrl,omitempty"`
	Author      string          `json:"author"`
	Body        string          `json:"body"`
	CreatedAt   string          `json:"createdAt,omitempty"`

	Suggestions []Suggestion `json:"suggestions,omitempty"`
}
type Suggestion struct {
	ID       int    `json:"id"`
	Line     int    `json:"line"`
	From     string `json:"from"`
	To       string `json:"to"`
	Applied  bool   `json:"applied"`
	CanApply bool   `json:"canApply"`
}
type ReviewApproval struct {
	SHA            string `json:"sha"`
	Allowed        bool   `json:"allowed"`
	Approved       bool   `json:"approved"`
	Reauthenticate bool   `json:"reauthenticate"`
	Remaining      *int   `json:"remaining,omitempty"`
}

type Review struct {
	Pull       *PullDetail     `json:"pull,omitempty"`
	Item       *Task           `json:"item,omitempty"`
	Approval   *ReviewApproval `json:"approval,omitempty"`
	ApprovedBy []string        `json:"approvedBy,omitempty"`
	Number     int             `json:"number"`
	State      string          `json:"state"`
	IsDraft    bool            `json:"isDraft"`
	Title      string          `json:"title"`
	URL        string          `json:"url"`
	Branch     string          `json:"headRefName"`
	Reviewers  []string        `json:"reviewers"`
	Approvals  int             `json:"approvals"`
	Checks     []Check         `json:"checks"`
	Comments   []Comment       `json:"comments"`
}

func Run(ctx context.Context, dir string, args ...string) ([]byte, error) {
	if account := tracker.Hosted(ctx); account.ID != "" {
		return account.API(ctx, args...)
	}
	return runCLI(ctx, dir, nil, args...)
}

func Send(ctx context.Context, method, path string, body map[string]any) ([]byte, error) {
	if account := tracker.Hosted(ctx); account.ID != "" {
		return account.Request(ctx, method, path, body, "", false)
	}
	if body == nil {
		return runCLI(ctx, "", nil, "api", "-X", method, path)
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	return runCLI(ctx, "", bytes.NewReader(raw), "api", "-X", method, path, "--input", "-")
}

func runCLI(ctx context.Context, dir string, input io.Reader, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "gh", args...)
	cmd.Dir = dir
	cmd.Stdin = input
	cmd.Env = append(os.Environ(), "GH_PROMPT_DISABLED=1")
	data, err := cmd.Output()
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			msg := strings.TrimSpace(string(exit.Stderr))
			if msg != "" {
				lower := strings.ToLower(msg)
				switch {
				case strings.Contains(lower, "rate limit"):
					return nil, fmt.Errorf("GitHub is rate limiting requests. Check the API budget in Settings: %s", msg)
				case strings.Contains(lower, "http 401") || strings.Contains(lower, "gh auth login"):
					return nil, errors.New("GitHub authentication is unavailable. Sign in with gh auth login")
				case strings.Contains(lower, "http 403"):
					return nil, errors.New("GitHub did not allow access. Check repository permissions and SSO")
				case strings.Contains(lower, "http 404"):
					return nil, errors.New("GitHub repository is unavailable. Check the origin and repository access")
				case strings.Contains(lower, "dial tcp"):
					return nil, errors.New("GitHub is unreachable. Check your network connection")
				}
				return nil, errors.New(msg)
			}
		}
	}
	return data, err
}

const reviewFields = `number title state url isDraft headRefName
reviewRequests(first:30){nodes{requestedReviewer{... on User{login} ... on Team{slug}}}}
latestReviews(first:50){nodes{state author{login}}}
commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{
... on CheckRun{name status conclusion detailsUrl} ... on StatusContext{context state targetUrl}
}}}}}}
reviewThreads(first:50){nodes{id isResolved path line diffSide comments(first:20){nodes{id body diffHunk createdAt author{login} reactionGroups{content reactors{totalCount}}}}}}`

type node struct {
	Review
	ReviewRequests struct {
		Nodes []struct{ RequestedReviewer struct{ Login, Slug string } }
	}
	LatestReviews struct {
		Nodes []struct {
			State  string
			Author struct{ Login string }
		}
	}
	Commits struct {
		Nodes []struct {
			Commit struct {
				StatusCheckRollup struct {
					Contexts struct {
						Nodes []struct{ Name, Status, Conclusion, DetailsUrl, Context, State, TargetUrl string }
					}
				}
			}
		}
	}
	ReviewThreads struct {
		Nodes []struct {
			ID, Path, DiffSide string
			Line               int
			IsResolved         bool
			Comments           struct {
				Nodes []struct {
					ID, Body, DiffHunk string
					CreatedAt          string
					Author             struct{ Login string }
					ReactionGroups     []struct {
						Content  string
						Reactors struct{ TotalCount int }
					}
				}
			}
		}
	}
}

var runPath = regexp.MustCompile(`/actions/runs/([0-9]+)(?:/|$)`)

func (n node) normalized() Review {
	r := n.Review
	r.State = map[string]string{"OPEN": "Open", "CLOSED": "Closed", "MERGED": "Merged"}[r.State]
	if r.IsDraft && r.State == "Open" {
		r.State = "Draft"
	}
	r.Checks = []Check{}
	r.Reviewers = []string{}
	r.Comments = []Comment{}
	for _, v := range n.ReviewRequests.Nodes {
		r.Reviewers = append(r.Reviewers, v.RequestedReviewer.Login+v.RequestedReviewer.Slug)
	}
	for _, v := range n.LatestReviews.Nodes {
		if v.State == "APPROVED" {
			r.Approvals++
		}
	}
	for _, v := range n.Commits.Nodes {
		for i, c := range v.Commit.StatusCheckRollup.Contexts.Nodes {
			name, url, result := c.Name, c.DetailsUrl, c.Conclusion
			if name == "" {
				name, url, result = c.Context, c.TargetUrl, c.State
			}
			status := "pending"
			switch result {
			case "SUCCESS", "NEUTRAL", "SKIPPED":
				status = "passed"
			case "FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE":
				status = "failed"
			}
			run := ""
			if m := runPath.FindStringSubmatch(url); m != nil {
				run = m[1]
			}
			r.Checks = append(r.Checks, Check{ID: strconv.Itoa(i), Name: name, Status: status, URL: url, Run: run})
		}
	}
	for _, t := range n.ReviewThreads.Nodes {
		if t.IsResolved || len(t.Comments.Nodes) == 0 {
			continue
		}
		first := t.Comments.Nodes[0]
		lines := []string{}
		messages := []CommentMessage{}
		reactions := []string{}
		line := t.Line
		if t.DiffSide == "LEFT" {
			line = -line
		}
		for _, g := range first.ReactionGroups {
			if g.Reactors.TotalCount > 0 {
				reactions = append(reactions, g.Content)
			}
		}
		for _, m := range t.Comments.Nodes {
			lines = append(lines, m.Author.Login+": "+m.Body)
			messages = append(messages, CommentMessage{Author: m.Author.Login, Body: m.Body, CreatedAt: m.CreatedAt})
		}
		r.Comments = append(r.Comments, Comment{ID: t.ID, CommentID: first.ID, Path: t.Path, Context: first.DiffHunk, Text: strings.Join(lines, "\n"), Reactions: reactions, Messages: messages, Line: line})
	}
	return r
}

func (c *Client) Reviews(ctx context.Context, dir, owner, repo string, branches []string, active ...string) (map[string]Review, error) {
	key := owner + "/" + repo + "\x00" + dir + "\x00" + strings.Join(branches, "\x00") + "\x00" + strings.Join(active, "\x00")
	fields := []string{}
	args := []string{"api", "graphql", "-i", "-f", "owner=" + owner, "-f", "repo=" + repo}
	vars := "$owner:String!,$repo:String!"
	for i, b := range branches {
		selection := reviewFields
		if len(active) > 0 && b != active[0] {
			selection, _, _ = strings.Cut(selection, "reviewThreads")
		}
		v := "b" + strconv.Itoa(i)
		if number, ok := strings.CutPrefix(b, ":"); ok {
			vars += ",$" + v + ":Int!"
			fields = append(fields, v+":pullRequest(number:$"+v+"){"+selection+"}")
			args = append(args, "-F", v+"="+number)
			continue
		}
		vars += ",$" + v + ":String!"
		fields = append(fields, v+":pullRequests(headRefName:$"+v+",first:1,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{"+selection+"}}")
		args = append(args, "-f", v+"="+b)
	}
	args = append(args, "-f", "query=query("+vars+"){repository(owner:$owner,name:$repo){"+strings.Join(fields, " ")+"}}")
	data, err := c.cache.Fetch(tracker.Hosted(ctx).ID+"\x00"+key, func(etag string) ([]byte, error) {
		if etag != "" {
			args = append(args, "-H", "If-None-Match: "+etag)
		}
		return Run(ctx, dir, args...)
	})
	if err != nil {
		return nil, err
	}
	var payload struct {
		Data struct {
			Repository map[string]json.RawMessage
		}
		Errors []struct{ Message string }
	}
	if err = json.Unmarshal(data, &payload); err != nil {
		return nil, err
	}
	if len(payload.Errors) > 0 {
		return nil, errors.New(payload.Errors[0].Message)
	}
	if payload.Data.Repository == nil {
		return nil, errors.New("GitHub repository is unavailable")
	}
	reviews := map[string]Review{}
	for i, b := range branches {
		raw := payload.Data.Repository["b"+strconv.Itoa(i)]
		if len(raw) == 0 || string(raw) == "null" {
			continue
		}
		if strings.HasPrefix(b, ":") {
			var n node
			if err := json.Unmarshal(raw, &n); err != nil {
				return nil, err
			}
			reviews[b] = n.normalized()
			continue
		}
		var connection struct{ Nodes []node }
		if err := json.Unmarshal(raw, &connection); err != nil {
			return nil, err
		}
		if len(connection.Nodes) > 0 {
			reviews[b] = connection.Nodes[0].normalized()
		}
	}

	return reviews, nil
}
func Log(ctx context.Context, dir, run string) (string, error) {
	if _, err := strconv.ParseUint(run, 10, 64); err != nil {
		return "", fmt.Errorf("Invalid Actions run")
	}
	return ReadLog(ctx, dir, "gh", "run", "view", run, "--log-failed")
}
func Thread(ctx context.Context, dir, action, id, text string) error {
	args := []string{"api", "graphql", "-f", "id=" + id}
	var query string
	switch action {
	case "reply":
		query = `mutation($id:ID!,$text:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id,body:$text}){comment{id}}}`
		args = append(args, "-f", "text="+text)
	case "resolve":
		query = `mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{id}}}`
	case "reopen":
		query = `mutation($id:ID!){unresolveReviewThread(input:{threadId:$id}){thread{id}}}`
	case "react":
		if text == "👍" {
			text = "THUMBS_UP"
		}
		query = `mutation($id:ID!,$text:ReactionContent!){addReaction(input:{subjectId:$id,content:$text}){reaction{content}}}`
		args = append(args, "-f", "text="+text)
	default:
		return errors.New("Unknown review action")
	}
	_, err := Run(ctx, dir, append(args, "-f", "query="+query)...)
	return err
}
