package jira

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

var jiraSearchFields = []string{
	"summary",
	"description",
	"status",
	"priority",
	"issuetype",
	"assignee",
	"reporter",
	"labels",
	"project",
	"parent",
	"timetracking",
	"created",
	"updated",
	"customfield_10016",
	"customfield_10020",
	"customfield_10026",
	"components",
	"fixVersions",
	"versions",
	"resolution",
	"watches",
	"epic",
	"flagged",
	"statuscategorychangedate",
}

func (c Client) ListProjects(ctx context.Context, siteID, siteName string) ([]Project, error) {
	prefix := c.apiPrefix()
	if c.AuthType == "server" {
		var raw []map[string]any
		if err := c.Request(ctx, "GET", prefix+"/project", nil, &raw); err != nil {
			return nil, err
		}
		out := make([]Project, 0, len(raw))
		for _, item := range raw {
			out = append(out, Project{
				ID:       asStr(item["id"]),
				Key:      asStr(item["key"]),
				Name:     asStr(item["name"]),
				SiteID:   siteID,
				SiteName: siteName,
			})
		}
		return out, nil
	}
	out := []Project{}
	for start := 0; ; {
		var res struct {
			Values []map[string]any `json:"values"`
			Total  int              `json:"total"`
			IsLast bool             `json:"isLast"`
		}
		if err := c.Request(ctx, "GET", prefix+"/project/search?maxResults=100&startAt="+strconv.Itoa(start), nil, &res); err != nil {
			return nil, err
		}
		for _, item := range res.Values {
			out = append(out, Project{
				ID:       asStr(item["id"]),
				Key:      asStr(item["key"]),
				Name:     asStr(item["name"]),
				SiteID:   siteID,
				SiteName: siteName,
			})
		}
		start += len(res.Values)
		if res.IsLast || len(res.Values) == 0 || (res.Total > 0 && start >= res.Total) {
			break
		}
	}
	return out, nil
}

func (c Client) ListFavouriteFilters(ctx context.Context) ([]SavedFilter, error) {
	var raw []map[string]any
	if err := c.Request(ctx, "GET", c.apiPrefix()+"/filter/favourite", nil, &raw); err != nil {
		return nil, err
	}
	out := make([]SavedFilter, 0, len(raw))
	for _, item := range raw {
		fav, _ := item["favourite"].(bool)
		out = append(out, SavedFilter{
			ID:          asStr(item["id"]),
			Name:        asStr(item["name"]),
			JQL:         asStr(item["jql"]),
			Description: asStr(item["description"]),
			Favourite:   fav,
		})
	}
	return out, nil
}

func escapeJQLString(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	return `"` + s + `"`
}

func buildIssuesJQL(projectKey, filter, query string, statuses []string, currentSprint bool, filterID string) string {
	var clauses []string
	if fid := strings.TrimSpace(filterID); fid != "" && validID.MatchString(fid) {
		clauses = append(clauses, "filter = "+fid)
	}
	if pk := strings.TrimSpace(projectKey); pk != "" {
		clauses = append(clauses, "project = "+escapeJQLString(pk))
	}
	if strings.TrimSpace(filterID) == "" {
		switch strings.TrimSpace(filter) {
		case "board":
		case "assigned":
			clauses = append(clauses, "assignee = currentUser() AND statusCategory != Done")
		case "reported":
			clauses = append(clauses, "reporter = currentUser() AND statusCategory != Done")
		case "done":
			clauses = append(clauses, "statusCategory = Done")
		case "all":
			clauses = append(clauses, "statusCategory != Done")
		default:
			clauses = append(clauses, "statusCategory != Done")
		}
	}
	if len(statuses) > 0 {
		quoted := make([]string, 0, len(statuses))
		for _, st := range statuses {
			if trimmed := strings.TrimSpace(st); trimmed != "" {
				quoted = append(quoted, escapeJQLString(trimmed))
			}
		}
		if len(quoted) > 0 {
			clauses = append(clauses, "status in ("+strings.Join(quoted, ", ")+")")
		}
	}
	if currentSprint {
		clauses = append(clauses, "sprint in openSprints()")
	}
	if q := strings.TrimSpace(query); q != "" {
		if strings.HasPrefix(q, "jql:") {
			return strings.TrimSpace(strings.TrimPrefix(q, "jql:"))
		}
		if validID.MatchString(q) && strings.Contains(q, "-") {
			clauses = append(clauses, "(key = "+escapeJQLString(strings.ToUpper(q))+" OR text ~ "+escapeJQLString(q)+")")
		} else {
			clauses = append(clauses, "text ~ "+escapeJQLString(q))
		}
	}
	if len(clauses) == 0 {
		clauses = append(clauses, `created >= "1970-01-01"`)
	}
	return strings.Join(clauses, " AND ") + " ORDER BY updated DESC"
}

func (c Client) ListIssuePage(ctx context.Context, projectKey, filter, query string, statuses []string, currentSprint bool, filterID, siteID, siteName, cursor string) ([]Issue, string, error) {
	rows, next, err := c.search(ctx, buildIssuesJQL(projectKey, filter, query, statuses, currentSprint, filterID), jiraSearchFields, 100, cursor)
	if err != nil {
		return nil, "", err
	}
	out := make([]Issue, 0, len(rows))
	for _, raw := range rows {
		out = append(out, c.mapIssue(raw, siteID, siteName))
	}
	return out, next, nil
}

func (c Client) search(ctx context.Context, jql string, fields []string, limit int, cursor string, expand ...string) ([]map[string]any, string, error) {
	body := map[string]any{"jql": jql, "maxResults": limit, "fields": fields}
	if len(expand) > 0 {
		body["expand"] = strings.Join(expand, ",")
		if c.AuthType == "server" {
			body["expand"] = expand
		}
	}
	path := "/rest/api/3/search/jql"
	start := 0
	if c.AuthType == "server" {
		path = "/rest/api/2/search"
		if cursor != "" {
			n, err := strconv.Atoi(cursor)
			if err != nil || n < 0 {
				return nil, "", errors.New("Invalid Jira offset")
			}
			start = n
		}
		body["startAt"] = start
	} else if cursor != "" {
		body["nextPageToken"] = cursor
	}
	var res struct {
		Issues        []map[string]any
		Total         int
		NextPageToken string
		IsLast        bool
	}
	if err := c.Request(ctx, "POST", path, body, &res); err != nil {
		return nil, "", err
	}
	next := res.NextPageToken
	if c.AuthType == "server" && len(res.Issues) > 0 && start+len(res.Issues) < res.Total {
		next = strconv.Itoa(start + len(res.Issues))
	}
	if res.IsLast || next == cursor {
		next = ""
	}
	return res.Issues, next, nil
}

func (c Client) GetIssue(ctx context.Context, key, siteID, siteName string) (Issue, error) {
	if strings.TrimSpace(key) == "" {
		return Issue{}, errors.New("Issue key is required")
	}
	epic := make(chan map[string]any, 1)
	go func() {
		ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		var res struct{ Fields map[string]any }
		if c.Request(ctx, "GET", "/rest/agile/1.0/issue/"+url.PathEscape(key)+"?fields=epic", nil, &res) != nil {
			res.Fields = nil
		}
		epic <- res.Fields
	}()
	var raw map[string]any
	fields := append(append([]string(nil), jiraSearchFields...), "attachment")
	path := c.apiPrefix() + "/issue/" + url.PathEscape(key) + "?fields=" + url.QueryEscape(strings.Join(fields, ","))
	if err := c.Request(ctx, "GET", path, nil, &raw); err != nil {
		return Issue{}, err
	}
	if extra := <-epic; extra["epic"] != nil {
		if fields, ok := raw["fields"].(map[string]any); ok && fields["epic"] == nil {
			fields["epic"] = extra["epic"]
		}
	}
	return c.mapIssue(raw, siteID, siteName), nil
}

func (c Client) ListTransitions(ctx context.Context, key string) ([]Transition, error) {
	issuePath := c.apiPrefix() + "/issue/" + url.PathEscape(key) + "/transitions"
	var res struct {
		Transitions []map[string]any `json:"transitions"`
	}
	err := c.Request(ctx, "GET", issuePath+"?expand=transitions.fields", nil, &res)
	if err != nil {
		var statusErr *tracker.HTTPStatusError
		if errors.As(err, &statusErr) && (statusErr.StatusCode == http.StatusBadRequest || statusErr.StatusCode == http.StatusForbidden || statusErr.StatusCode == http.StatusNotFound) {
			err = c.Request(ctx, "GET", issuePath, nil, &res)
		}
		if err != nil {
			return nil, err
		}
	}
	out := make([]Transition, 0, len(res.Transitions))
	for _, tr := range res.Transitions {
		item := Transition{
			ID:   asStr(tr["id"]),
			Name: asStr(tr["name"]),
			To:   mapStatus(tr["to"]),
		}
		if rawFields, ok := tr["fields"].(map[string]any); ok {
			for fk, fv := range rawFields {
				if cf := mapCreateField(fv, fk); cf != nil {
					item.Fields = append(item.Fields, *cf)
				}
			}
		}
		out = append(out, item)
	}
	return out, nil
}

func (c Client) ListIssueComments(ctx context.Context, key string) ([]Comment, error) {
	var res struct {
		Comments []map[string]any `json:"comments"`
	}
	path := c.apiPrefix() + "/issue/" + url.PathEscape(key) + "/comment?maxResults=100"
	if err := c.Request(ctx, "GET", path, nil, &res); err != nil {
		return nil, err
	}
	out := make([]Comment, 0, len(res.Comments))
	for _, item := range res.Comments {
		out = append(out, Comment{
			ID:        asStr(item["id"]),
			Body:      c.renderBody(item["body"]),
			CreatedAt: asStr(item["created"]),
			UpdatedAt: asStr(item["updated"]),
			User:      mapUser(item["author"]),
		})
	}
	return out, nil
}

func (c Client) ListPriorities(ctx context.Context) ([]Priority, error) {
	var raw []map[string]any
	if err := c.Request(ctx, "GET", c.apiPrefix()+"/priority", nil, &raw); err != nil {
		return nil, err
	}
	out := make([]Priority, 0, len(raw))
	for _, item := range raw {
		out = append(out, Priority{
			ID:      asStr(item["id"]),
			Name:    asStr(item["name"]),
			IconURL: asStr(item["iconUrl"]),
		})
	}
	return out, nil
}

func (c Client) AvatarForLogin(ctx context.Context, username string) (string, error) {
	if c.AuthType != "server" || username == "" || strings.ContainsAny(username, " \t\r\n/*?") {
		return "", errors.New("Avatar is unavailable")
	}
	type profile struct {
		Name       string
		Active     bool
		AvatarURLs map[string]any
	}
	var user profile
	query := url.Values{"username": {username}}
	endpoint := c.apiPrefix() + "/user"
	lookupErr := c.Request(ctx, http.MethodGet, endpoint+"?"+query.Encode(), nil, &user)
	if lookupErr == nil {
		return userAvatarURL(user.AvatarURLs), nil
	}
	var status *tracker.HTTPStatusError
	if !errors.As(lookupErr, &status) || status.StatusCode != http.StatusNotFound || strings.Contains(username, "@") {
		return "", lookupErr
	}
	const limit = 20
	query.Set("maxResults", strconv.Itoa(limit))
	var candidates []profile
	if err := c.Request(ctx, http.MethodGet, endpoint+"/search?"+query.Encode(), nil, &candidates); err != nil {
		return "", err
	}
	if len(candidates) >= limit {
		return "", lookupErr
	}
	var match *profile
	for i, candidate := range candidates {
		login, domain, ok := strings.Cut(candidate.Name, "@")
		if !candidate.Active || !ok || domain == "" || strings.Contains(domain, "@") || !strings.EqualFold(login, username) {
			continue
		}
		if match != nil {
			return "", lookupErr
		}
		match = &candidates[i]
	}
	if match == nil {
		return "", lookupErr
	}
	return userAvatarURL(match.AvatarURLs), nil
}

func (c Client) ListAssignableUsers(ctx context.Context, projectKey, query string) ([]User, error) {
	params := url.Values{}
	if strings.TrimSpace(projectKey) != "" {
		params.Set("project", strings.TrimSpace(projectKey))
	}
	if c.AuthType == "server" {
		if strings.TrimSpace(query) != "" {
			params.Set("username", strings.TrimSpace(query))
		}
	} else {
		if strings.TrimSpace(query) != "" {
			params.Set("query", strings.TrimSpace(query))
		}
	}
	params.Set("maxResults", "50")
	var raw []map[string]any
	if err := c.Request(ctx, "GET", c.apiPrefix()+"/user/assignable/search?"+params.Encode(), nil, &raw); err != nil {
		return nil, err
	}
	out := make([]User, 0, len(raw))
	for _, item := range raw {
		if u := mapUser(item); u != nil {
			out = append(out, *u)
		}
	}
	return out, nil
}

func (c Client) ListIssueTypes(ctx context.Context, projectKeyOrID string) ([]IssueType, error) {
	if !validID.MatchString(projectKeyOrID) {
		return nil, errors.New("Invalid project")
	}
	var res struct {
		Values     []map[string]any `json:"values"`
		IssueTypes []map[string]any `json:"issueTypes"`
	}
	path := c.apiPrefix() + "/issue/createmeta/" + projectKeyOrID + "/issuetypes?maxResults=100"
	if err := c.Request(ctx, "GET", path, nil, &res); err != nil {
		return nil, err
	}
	items := res.Values
	if len(items) == 0 {
		items = res.IssueTypes
	}
	out := make([]IssueType, 0, len(items))
	for _, item := range items {
		subtask, _ := item["subtask"].(bool)
		out = append(out, IssueType{
			ID:          asStr(item["id"]),
			Name:        asStr(item["name"]),
			Description: asStr(item["description"]),
			IconURL:     asStr(item["iconUrl"]),
			Subtask:     subtask,
		})
	}
	return out, nil
}

func (c Client) ListCreateFields(ctx context.Context, projectKeyOrID, issueTypeID string) ([]CreateField, error) {
	if !validID.MatchString(projectKeyOrID) || !validID.MatchString(issueTypeID) {
		return nil, errors.New("Invalid project or issue type")
	}
	var res struct {
		Values []map[string]any `json:"values"`
		Fields []map[string]any `json:"fields"`
	}
	path := c.apiPrefix() + "/issue/createmeta/" + projectKeyOrID + "/issuetypes/" + issueTypeID + "?maxResults=100"
	if err := c.Request(ctx, "GET", path, nil, &res); err != nil {
		return nil, err
	}
	items := res.Values
	if len(items) == 0 {
		items = res.Fields
	}
	out := make([]CreateField, 0, len(items))
	for _, item := range items {
		fk := asStr(item["fieldId"])
		if fk == "" {
			fk = asStr(item["key"])
		}
		if cf := mapCreateField(item, fk); cf != nil {
			out = append(out, *cf)
		}
	}
	return out, nil
}

func (c Client) GetProjectStatusOrder(ctx context.Context, projectKey string) ProjectStatusOrder {
	if strings.TrimSpace(projectKey) == "" {
		return ProjectStatusOrder{StatusIDsByColumn: [][]string{}}
	}
	var boardsRes struct {
		Values []map[string]any `json:"values"`
		Total  int              `json:"total"`
		IsLast *bool            `json:"isLast"`
	}
	q := url.Values{}
	q.Set("projectKeyOrId", projectKey)
	q.Set("maxResults", "2")
	if err := c.Request(ctx, "GET", "/rest/agile/1.0/board?"+q.Encode(), nil, &boardsRes); err != nil {
		return ProjectStatusOrder{StatusIDsByColumn: [][]string{}}
	}
	if len(boardsRes.Values) != 1 {
		return ProjectStatusOrder{StatusIDsByColumn: [][]string{}}
	}
	boardID := asStr(boardsRes.Values[0]["id"])
	if boardID == "" {
		return ProjectStatusOrder{StatusIDsByColumn: [][]string{}}
	}
	return c.BoardOrder(ctx, boardID)
}
func (c Client) BoardOrder(ctx context.Context, boardID string) ProjectStatusOrder {
	var cfg map[string]any
	if err := c.Request(ctx, "GET", "/rest/agile/1.0/board/"+url.PathEscape(boardID)+"/configuration", nil, &cfg); err != nil {
		return ProjectStatusOrder{StatusIDsByColumn: [][]string{}}
	}
	return parseBoardOrder(cfg)
}

func parseBoardOrder(cfg map[string]any) ProjectStatusOrder {
	rawCols, _ := asMap(cfg["columnConfig"])["columns"].([]any)
	seen := map[string]bool{}
	statusIDsByCol := [][]string{}
	boardCols := []BoardColumn{}
	for _, rawCol := range rawCols {
		col := asMap(rawCol)
		rawStatuses, _ := col["statuses"].([]any)
		colIDs := []string{}
		for _, rs := range rawStatuses {
			sid := asStr(asMap(rs)["id"])
			if sid != "" && !seen[sid] {
				seen[sid] = true
				colIDs = append(colIDs, sid)
			}
		}
		if len(colIDs) > 0 {
			statusIDsByCol = append(statusIDsByCol, colIDs)
		}
		if name := strings.TrimSpace(asStr(col["name"])); name != "" {
			boardCols = append(boardCols, BoardColumn{Name: name, StatusIDs: colIDs})
		}
	}
	rank, _ := strconv.Atoi(asStr(asMap(cfg["ranking"])["rankCustomFieldId"]))
	return ProjectStatusOrder{StatusIDsByColumn: statusIDsByCol, Columns: boardCols, Rank: rank}
}
