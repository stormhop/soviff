package gitlab

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

func CLIHost() string {
	value := strings.TrimSpace(os.Getenv("GITLAB_HOST"))
	if value == "" {
		return "gitlab.com"
	}
	host, _ := tracker.HostedHost(value)
	return host
}

func Host(ctx context.Context) string {
	if account := tracker.Hosted(ctx); account.ID != "" {
		return account.Host
	}
	return CLIHost()
}

func glabCommand(ctx context.Context, dir string, args ...string) *exec.Cmd {
	if len(args) > 0 && args[0] == "api" {
		args = append([]string{"api", "--hostname", CLIHost()}, args[1:]...)
	}
	cmd := exec.CommandContext(ctx, "glab", args...)
	cmd.Dir = dir
	return cmd
}

func run(ctx context.Context, dir string, args ...string) ([]byte, error) {
	if account := tracker.Hosted(ctx); account.ID != "" {
		return account.API(ctx, args...)
	}
	if CLIHost() == "" {
		return nil, errors.New("Invalid GitLab CLI host")
	}
	return runCLI(ctx, dir, nil, args...)
}

func sendJSON(ctx context.Context, method, path string, fields map[string]any) ([]byte, error) {
	if account := tracker.Hosted(ctx); account.ID != "" {
		return account.Request(ctx, method, path, fields, "", false)
	}
	if CLIHost() == "" {
		return nil, errors.New("Invalid GitLab CLI host")
	}
	body, err := json.Marshal(fields)
	if err != nil {
		return nil, err
	}
	return runCLI(ctx, "", body, "api", "-X", method, path, "-H", "Content-Type: application/json", "--input", "-")
}

func runCLI(ctx context.Context, dir string, body []byte, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	cmd := glabCommand(ctx, dir, args...)
	if body != nil {
		cmd.Stdin = bytes.NewReader(body)
	}
	data, err := cmd.Output()
	if err != nil && ctx.Err() != nil {
		return nil, ctx.Err()
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) && len(exit.Stderr) > 0 {
		return nil, errors.New(strings.TrimSpace(string(exit.Stderr)))
	}
	return data, err
}

type item struct {
	IID                       int
	Title, Description, State string
	URL                       string `json:"web_url"`
	Updated                   string `json:"updated_at"`
	Branch                    string `json:"source_branch"`
	Labels                    []string
	Draft                     bool
	Assignees, Reviewers      []participant
	Pipeline                  *struct {
		ID        int
		Status    string
		SHA       string
		Ref       string
		ProjectID int64  `json:"project_id"`
		Updated   string `json:"updated_at"`
		URL       string `json:"web_url"`
	} `json:"head_pipeline"`
}

func endpoint(repo string) string { return "projects/" + url.PathEscape(repo) + "/" }
func Tasks(ctx context.Context, dir, repo, search string, page int) ([]github.Task, error) {
	out := []github.Task{}
	for _, kind := range []string{"issues", "merge_requests"} {
		data, err := run(ctx, dir, "api", endpoint(repo)+kind+"?scope=all&order_by=updated_at&per_page=100&page="+strconv.Itoa(page)+"&search="+url.QueryEscape(search))
		if err != nil {
			return nil, err
		}
		var items []item
		if err = json.Unmarshal(data, &items); err != nil {
			return nil, err
		}
		for _, i := range items {
			t := github.Task{Provider: "GitLab", Number: i.IID, ID: "#" + strconv.Itoa(i.IID), Title: i.Title, Body: i.Description, URL: i.URL, Updated: i.Updated, Labels: i.Labels, State: i.State, Kind: "Issue", Branch: i.Branch}
			if kind == "merge_requests" {
				t.Kind = "MR"
				t.Repo = repo
				for _, u := range i.Reviewers {
					t.Reviewers = append(t.Reviewers, u.Username)
				}
				if i.Pipeline != nil {
					t.Checks = i.Pipeline.Status
				}
				t.ID = "!" + strconv.Itoa(i.IID)
			}
			for _, a := range i.Assignees {
				t.Assignees = append(t.Assignees, a.Username)
			}
			out = append(out, t)
		}
	}
	return out, nil
}

type Client struct{ cache tracker.ReviewCache }

func (c *Client) Reviews(ctx context.Context, dir, repo string, branches []string) (map[string]github.Review, error) {
	const fields = "iid title state draft webUrl sourceBranch reviewers(first:30){nodes{username}} approvedBy(first:50){nodes{username}} headPipeline{id status path}"
	args := []string{"api", "graphql", "-i", "-f", "path=" + repo}
	vars := []string{"$path:ID!"}
	aliases := []string{}
	for i, branch := range branches {
		v := "b" + strconv.Itoa(i)
		filter := "sourceBranches"
		value := branch
		if n, ok := strings.CutPrefix(branch, ":"); ok {
			filter = "iids"
			value = n
		}
		vars = append(vars, "$"+v+":String!")
		aliases = append(aliases, v+":mergeRequests("+filter+":[ $"+v+" ],first:1,sort:UPDATED_DESC){nodes{"+fields+"}}")
		args = append(args, "-f", v+"="+value)
	}
	q := "query(" + strings.Join(vars, ",") + "){project(fullPath:$path){" + strings.Join(aliases, " ") + "}}"
	data, err := c.cache.Fetch(Host(ctx)+"\x00"+tracker.Hosted(ctx).ID+"\x00"+dir+"\x00"+repo+"\x00"+strings.Join(branches, "\x00"), func(etag string) ([]byte, error) {
		if etag != "" {
			args = append(args, "-H", "If-None-Match: "+etag)
		}
		return run(ctx, dir, append(args, "-f", "query="+q)...)
	})
	if err != nil {
		return nil, err
	}
	var response struct {
		Errors []struct{ Message string }
		Data   struct {
			Project map[string]struct {
				Nodes []struct {
					IID, Title, State, WebURL, SourceBranch string
					Draft                                   bool
					Reviewers, ApprovedBy                   struct{ Nodes []struct{ Username string } }
					HeadPipeline                            *struct{ ID, Path, Status string }
				}
			}
		}
	}
	if err = json.Unmarshal(data, &response); err != nil {
		return nil, err
	}
	if len(response.Errors) > 0 {
		return nil, errors.New(response.Errors[0].Message)
	}
	if response.Data.Project == nil {
		return nil, errors.New("GitLab project is unavailable")
	}
	out := map[string]github.Review{}
	for i, branch := range branches {
		nodes := response.Data.Project["b"+strconv.Itoa(i)].Nodes
		if len(nodes) == 0 {
			continue
		}
		v := nodes[0]
		number, err := strconv.Atoi(v.IID)
		if err != nil {
			return nil, err
		}
		r := github.Review{Number: number, Title: v.Title, State: map[string]string{"opened": "Open", "merged": "Merged", "closed": "Closed"}[strings.ToLower(v.State)], IsDraft: v.Draft, URL: v.WebURL, Branch: v.SourceBranch, Approvals: len(v.ApprovedBy.Nodes), Reviewers: []string{}, Checks: []github.Check{}, Comments: []github.Comment{}}
		if r.State == "Open" && r.IsDraft {
			r.State = "Draft"
		}
		for _, u := range v.ApprovedBy.Nodes {
			r.ApprovedBy = append(r.ApprovedBy, u.Username)
		}
		for _, u := range v.Reviewers.Nodes {
			r.Reviewers = append(r.Reviewers, u.Username)
		}
		if p := v.HeadPipeline; p != nil {
			id := p.ID[strings.LastIndex(p.ID, "/")+1:]
			status := "pending"
			switch strings.ToLower(p.Status) {
			case "success", "skipped":
				status = "passed"
			case "failed", "canceled":
				status = "failed"
			}
			target, err := url.Parse(v.WebURL)
			if err != nil {
				return nil, err
			}
			target.Path = p.Path
			r.Checks = append(r.Checks, github.Check{ID: id, Name: "Pipeline #" + id, Status: status, URL: target.String()})
		}
		out[branch] = r
	}
	return out, nil
}
func Comments(ctx context.Context, dir, repo, kind string, n int) (any, error) {
	resource := "issues"
	if kind == "MR" {
		resource = "merge_requests"
	}
	data, err := run(ctx, dir, "api", endpoint(repo)+resource+"/"+strconv.Itoa(n)+"/notes?sort=asc&per_page=100")
	if err != nil {
		return nil, err
	}
	var notes []struct {
		ID      int
		Body    string
		Created string `json:"created_at"`
		Author  struct{ Username string }
	}
	if err = json.Unmarshal(data, &notes); err != nil {
		return nil, err
	}
	out := []any{}
	for _, v := range notes {
		out = append(out, map[string]any{"id": v.ID, "body": v.Body, "created_at": v.Created, "user": map[string]string{"login": v.Author.Username}})
	}
	return out, nil
}
func Create(ctx context.Context, dir, repo, title, body, base, head string, draft bool, labels []string) (string, error) {
	resource := "issues"
	args := []string{"-f", "title=" + title, "-f", "description=" + body}
	if head != "" {
		resource = "merge_requests"
		if draft {
			args[1] = "title=Draft: " + title
		}
		args = append(args, "-f", "source_branch="+head, "-f", "target_branch="+base)
	}
	if len(labels) > 0 {
		args = append(args, "-f", "labels="+strings.Join(labels, ","))
	}
	data, err := run(ctx, dir, append([]string{"api", "-X", "POST", endpoint(repo) + resource}, args...)...)
	if err != nil {
		return "", err
	}
	var i item
	if err = json.Unmarshal(data, &i); err != nil {
		return "", err
	}
	if i.URL == "" {
		return "", fmt.Errorf("GitLab returned no item URL")
	}
	return i.URL, nil
}
