package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"net/url"
	"strconv"
	"strings"
)

func (user participant) label() string {
	if user.Name != "" {
		return user.Name
	}
	return user.Username
}

type discussionNote struct {
	ID                           int
	Body                         string
	Resolvable, Resolved, System bool
	CreatedAt                    string      `json:"created_at"`
	ResolvedAt                   string      `json:"resolved_at"`
	ResolvedBy                   participant `json:"resolved_by"`
	Author                       participant
	Position                     struct {
		Path    string `json:"new_path"`
		Line    int    `json:"new_line"`
		OldPath string `json:"old_path"`
		OldLine int    `json:"old_line"`
	}
	Suggestions []struct {
		ID        int
		Line      int `json:"from_line"`
		Appliable bool
		Applied   bool
		From      string `json:"from_content"`
		To        string `json:"to_content"`
	}
}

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
	return discussions(ctx, dir, repo, r, false)
}

func InboxDiscussions(ctx context.Context, repo string, r *github.Review) error {
	return discussions(ctx, "", repo, r, true)
}

func discussions(ctx context.Context, dir, repo string, r *github.Review, all bool) error {
	for page := 1; ; page++ {
		path := endpoint(repo) + "merge_requests/" + strconv.Itoa(r.Number) + "/discussions?per_page=100"
		if page > 1 {
			path += "&page=" + strconv.Itoa(page)
		}
		data, err := run(ctx, dir, "api", path)
		if err != nil {
			return err
		}
		var discussions []struct {
			ID         string
			Notes      []discussionNote
			Individual bool `json:"individual_note"`
		}
		if err = json.Unmarshal(data, &discussions); err != nil {
			return err
		}
		for _, d := range discussions {
			if len(d.Notes) == 0 || (!all && (!d.Notes[0].Resolvable || d.Notes[0].Resolved)) {
				continue
			}
			var messages []string
			var threadMessages []github.CommentMessage
			var first *discussionNote
			var resolvedBy, resolvedAt string
			for _, n := range d.Notes {
				if n.System {
					continue
				}
				if first == nil {
					first = &n
				}
				if by := n.ResolvedBy.label(); n.Resolved && by != "" && (resolvedBy == "" || n.ResolvedAt > resolvedAt) {
					resolvedBy, resolvedAt = by, n.ResolvedAt
				}
				messages = append(messages, n.Author.Username+": "+n.Body)
				message := github.CommentMessage{Author: n.Author.Username, Body: n.Body, CreatedAt: n.CreatedAt}
				if all {
					message.ID = strconv.Itoa(n.ID)
					message.Name = n.Author.Name
					message.AvatarURL = n.Author.AvatarURL
					for _, s := range n.Suggestions {
						message.Suggestions = append(message.Suggestions, github.Suggestion{ID: s.ID, Line: s.Line, From: s.From, To: s.To, Applied: s.Applied, CanApply: s.Appliable})
					}
				}
				threadMessages = append(threadMessages, message)
			}
			if first == nil {
				continue
			}
			if first.Position.Path == "" {
				first.Position.Path = first.Position.OldPath
			}
			if !first.Resolved {
				resolvedBy, resolvedAt = "", ""
			}
			line := first.Position.Line
			if line == 0 && first.Position.OldLine > 0 {
				line = -first.Position.OldLine
			}
			location := ""
			if line > 0 {
				location = "Line " + strconv.Itoa(line)
			} else if line < 0 {
				location = "Old line " + strconv.Itoa(-line)
			}
			r.Comments = append(r.Comments, github.Comment{Individual: d.Individual || !first.Resolvable, Resolved: first.Resolved, ResolvedBy: resolvedBy, ResolvedAt: resolvedAt, ID: d.ID, CommentID: strconv.Itoa(first.ID), Path: first.Position.Path, Context: location, Text: strings.Join(messages, "\n"), Reactions: []string{}, Messages: threadMessages, Line: line})
		}
		if len(discussions) < 100 {
			return nil
		}
	}
}
func Log(ctx context.Context, dir, repo, id string) (string, error) {
	if _, err := strconv.ParseUint(id, 10, 64); err != nil {
		return "", err
	}
	if a := tracker.Hosted(ctx); a.ID != "" {
		data, err := run(ctx, dir, "api", endpoint(repo)+"jobs/"+id+"/trace")
		return string(data), err
	}
	return github.ReadLog(ctx, dir, "glab", "api", "--hostname", CLIHost(), endpoint(repo)+"jobs/"+id+"/trace")
}
func Thread(ctx context.Context, dir, repo string, mr int, id, action, text string) error {
	if mr <= 0 || strings.ContainsAny(id, "/?.") || (id == "" && action != "comment" && action != "discuss") {
		return errors.New("Invalid merge request discussion")
	}
	base := endpoint(repo) + "merge_requests/" + strconv.Itoa(mr) + "/"
	path := base + "discussions/" + url.PathEscape(id)
	var args []string
	if (action == "reply" || action == "comment" || action == "discuss") && strings.TrimSpace(text) == "" {
		return errors.New("Write a comment first")
	}
	switch action {
	case "comment", "discuss":
		resource := "notes"
		if action == "discuss" {
			resource = "discussions"
		}
		args = []string{"api", "-X", "POST", base + resource, "-f", "body=" + text}
	case "reply":
		args = []string{"api", "-X", "POST", path + "/notes", "-f", "body=" + text}
	case "resolve", "reopen":
		args = []string{"api", "-X", "PUT", path, "-F", "resolved=" + strconv.FormatBool(action == "resolve")}
	case "apply":
		number, err := strconv.ParseUint(id, 10, 63)
		if err != nil {
			return errors.New("Invalid suggestion")
		}
		args = []string{"api", "-X", "PUT", "suggestions/" + strconv.FormatUint(number, 10) + "/apply"}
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
	_, err := run(ctx, dir, "auth", "status", "--hostname", CLIHost())
	return err == nil
}
