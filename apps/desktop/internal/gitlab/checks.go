package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"net/url"
	"strconv"
	"strings"
)

func Details(ctx context.Context, dir, repo string, r *github.Review, pipeline string) error {
	if pipeline != "" {
		data, err := run(ctx, dir, "api", endpoint(repo)+"pipelines/"+pipeline+"/jobs?per_page=100")
		if err != nil {
			return err
		}
		var jobs []struct {
			ID           int
			Name, Status string
			URL          string `json:"web_url"`
		}
		if err = json.Unmarshal(data, &jobs); err != nil {
			return err
		}
		if len(jobs) > 0 {
			r.Checks = nil
		}
		for _, j := range jobs {
			status := "pending"
			switch j.Status {
			case "success", "skipped":
				status = "passed"
			case "failed", "canceled":
				status = "failed"
			}
			id := strconv.Itoa(j.ID)
			r.Checks = append(r.Checks, github.Check{ID: id, Run: id, Name: j.Name, Status: status, URL: j.URL})
		}
	}
	data, err := run(ctx, dir, "api", endpoint(repo)+"merge_requests/"+strconv.Itoa(r.Number)+"/discussions?per_page=100")
	if err != nil {
		return err
	}
	var discussions []struct {
		ID    string
		Notes []struct {
			ID                   int
			Body                 string
			Resolvable, Resolved bool
			Author               struct{ Username string }
			Position             struct {
				Path string `json:"new_path"`
				Line int    `json:"new_line"`
			}
		}
	}
	if err = json.Unmarshal(data, &discussions); err != nil {
		return err
	}
	for _, d := range discussions {
		if len(d.Notes) == 0 {
			continue
		}
		first := d.Notes[0]
		if !first.Resolvable || first.Resolved {
			continue
		}
		var messages []string
		for _, n := range d.Notes {
			messages = append(messages, n.Author.Username+": "+n.Body)
		}
		r.Comments = append(r.Comments, github.Comment{ID: d.ID, CommentID: strconv.Itoa(first.ID), Path: first.Position.Path, Context: "Line " + strconv.Itoa(first.Position.Line), Text: strings.Join(messages, "\n"), Reactions: []string{}})
	}
	return nil
}
func Log(ctx context.Context, dir, repo, id string) (string, error) {
	if _, err := strconv.ParseUint(id, 10, 64); err != nil {
		return "", err
	}
	return github.ReadLog(ctx, dir, "glab", "api", endpoint(repo)+"jobs/"+id+"/trace")
}
func Thread(ctx context.Context, dir, repo string, mr int, id, action, text string) error {
	if mr <= 0 || strings.ContainsAny(id, "/?.") {
		return errors.New("Invalid merge request discussion")
	}
	base := endpoint(repo) + "merge_requests/" + strconv.Itoa(mr) + "/"
	path := base + "discussions/" + url.PathEscape(id)
	var args []string
	switch action {
	case "reply":
		args = []string{"api", "-X", "POST", path + "/notes", "-f", "body=" + text}
	case "resolve":
		args = []string{"api", "-X", "PUT", path, "-F", "resolved=true"}
	case "react":
		if text == "👍" {
			text = "thumbsup"
		}
		args = []string{"api", "-X", "POST", base + "notes/" + url.PathEscape(id) + "/award_emoji", "-f", "name=" + text}
	default:
		return errors.New("Unknown discussion action")
	}
	_, err := run(ctx, dir, args...)
	return err
}
func Connected(ctx context.Context, dir string) bool {
	_, err := run(ctx, dir, "auth", "status", "--hostname", "gitlab.com")
	return err == nil
}
