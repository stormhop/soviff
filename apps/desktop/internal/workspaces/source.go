package workspaces

import (
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

var gitItemPath = regexp.MustCompile(`/(issues|pull|merge_requests)/([0-9]+)/?$`)
var linearPath = regexp.MustCompile(`/issue/([A-Za-z][A-Za-z0-9]*-[0-9]+)(/|$)`)
var jiraPath = regexp.MustCompile(`/browse/([A-Za-z][A-Za-z0-9_]*-[0-9]+)/?$`)

func LinkedSource(raw string) *model.WorkspaceAttachment {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" || u.User != nil || u.Hostname() == "" {
		return nil
	}
	host := strings.ToLower(u.Hostname())
	item := model.WorkspaceAttachment{URL: u.String(), Type: "issue"}
	switch {
	case host == "github.com" || host == "gitlab.com" || strings.Contains(u.Path, "/-/"):
		m := gitItemPath.FindStringSubmatch(u.Path)
		if m == nil {
			return nil
		}
		item.Provider = "gitlab"
		if host == "github.com" {
			item.Provider = "github"
		}
		item.Type = m[1]
		item.Number, _ = strconv.Atoi(m[2])
		item.Identifier = "#" + m[2]
		if item.Type == "merge_requests" {
			item.Identifier = "!" + m[2]
		}
	case host == "linear.app":
		m := linearPath.FindStringSubmatch(u.Path)
		if m == nil {
			return nil
		}
		item.Provider = "linear"
		item.Identifier = strings.ToUpper(m[1])
	default:
		m := jiraPath.FindStringSubmatch(u.Path)
		if m == nil {
			return nil
		}
		item.Provider = "jira"
		item.Identifier = strings.ToUpper(m[1])
	}
	item.Title = item.Identifier
	return &item
}
