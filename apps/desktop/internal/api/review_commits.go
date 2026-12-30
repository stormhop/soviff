package api

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
)

type reviewCommit struct {
	Login     string `json:"login,omitempty"`
	AvatarURL string `json:"avatarUrl,omitempty"`
	SHA       string `json:"sha"`
	Author    string `json:"author"`
	Message   string `json:"message"`
	Date      string `json:"date"`
	URL       string `json:"url"`
}

func reviewCommits(ctx context.Context, repo string, number int, lab bool, page int) (any, error) {
	if page > 100 {
		return nil, errors.New("Invalid commits page")
	}
	var raw []byte
	var err error
	if lab {
		raw, err = gitlab.Run(ctx, "api", fmt.Sprintf("projects/%s/merge_requests/%d/commits?per_page=50&page=%d", url.PathEscape(repo), number, page))
	} else {
		raw, err = github.Run(ctx, "", "api", fmt.Sprintf("repos/%s/pulls/%d/commits?per_page=50&page=%d", repo, number, page))
	}
	if err != nil {
		return nil, err
	}
	var data []struct {
		SHA, ID, Message string
		AuthorName       string `json:"author_name"`
		AuthorEmail      string `json:"author_email"`
		AuthoredDate     string `json:"authored_date"`
		CommittedDate    string `json:"committed_date"`
		WebURL           string `json:"web_url"`
		HTMLURL          string `json:"html_url"`
		Author           struct {
			Login     string
			AvatarURL string `json:"avatar_url"`
		}
		Commit struct {
			Message           string
			Author, Committer struct{ Name, Date string }
		}
	}
	if err = json.Unmarshal(raw, &data); err != nil {
		return nil, err
	}
	commits := make([]reviewCommit, 0, len(data))
	for _, entry := range data {
		if lab {
			login, _, _ := strings.Cut(entry.AuthorEmail, "@")
			if _, alias, ok := strings.Cut(login, "+"); ok && strings.Contains(entry.AuthorEmail, "@users.noreply.") {
				login = alias
			}
			commits = append(commits, reviewCommit{SHA: entry.ID, Login: login, Author: entry.AuthorName, Message: strings.TrimSpace(entry.Message), Date: cmp.Or(entry.AuthoredDate, entry.CommittedDate), URL: entry.WebURL})
		} else {
			name := entry.Author.Login
			if name == "" {
				name = entry.Commit.Author.Name
			}
			commits = append(commits, reviewCommit{SHA: entry.SHA, Author: name, Login: entry.Author.Login, AvatarURL: entry.Author.AvatarURL, Message: strings.TrimSpace(entry.Commit.Message), Date: cmp.Or(entry.Commit.Author.Date, entry.Commit.Committer.Date), URL: entry.HTMLURL})
		}
	}
	return map[string]any{"commits": commits, "hasMore": len(data) == 50 && page < 100}, nil
}
