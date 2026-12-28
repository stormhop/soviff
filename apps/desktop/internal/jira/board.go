package jira

import (
	"context"
	"errors"
	"net/url"
	"strconv"
	"strings"
)

type BoardOption struct {
	ID    int    `json:"id"`
	Name  string `json:"name"`
	Type  string `json:"type"`
	State string `json:"state"`
}

func (c Client) BoardOptions(ctx context.Context, project, name string, board int) ([]BoardOption, error) {
	path := "/rest/agile/1.0/board?projectKeyOrId=" + url.QueryEscape(project)
	if project == "" {
		path = "/rest/agile/1.0/board?name=" + url.QueryEscape(name)
	}
	if board > 0 {
		path = "/rest/agile/1.0/board/" + strconv.Itoa(board) + "/sprint?state=active,future"
	}
	out := []BoardOption{}
	for {
		var res struct {
			Values []BoardOption
			IsLast bool
			Total  int
		}
		if err := c.Request(ctx, "GET", path+"&maxResults=50&startAt="+strconv.Itoa(len(out)), nil, &res); err != nil {
			return nil, err
		}
		out = append(out, res.Values...)
		if project == "" && board == 0 {
			return out, nil
		}
		if res.IsLast || len(res.Values) == 0 || res.Total > 0 && len(out) >= res.Total || res.Total == 0 && len(res.Values) < 50 {
			return out, nil
		}
	}
}
func (c Client) BoardIssues(ctx context.Context, board, sprint int, blocked bool, filter, query string, statuses []string, current bool, filterID, siteID, siteName string) ([]Issue, error) {
	if filter == "all" {
		filter = "board"
	}
	jql := buildIssuesJQL("", filter, query, statuses, current && sprint == 0, filterID)
	if !strings.HasPrefix(strings.TrimSpace(query), "jql:") {
		jql = strings.TrimSuffix(jql, " ORDER BY updated DESC")
	}
	if blocked {
		if strings.HasPrefix(strings.TrimSpace(query), "jql:") {
			return nil, errors.New("Clear the blocked filter before using custom JQL")
		}
		jql = "(" + jql + ") AND Flagged is not EMPTY"
	}
	if sprint > 0 {
		if strings.HasPrefix(strings.TrimSpace(query), "jql:") {
			return nil, errors.New("Clear the sprint before using custom JQL")
		}
		jql = "(" + jql + ") AND sprint = " + strconv.Itoa(sprint)
	}
	path := "/rest/agile/1.0/board/" + strconv.Itoa(board) + "/issue"
	q := url.Values{"jql": {jql}, "fields": {strings.Join(jiraSearchFields, ",")}, "maxResults": {"100"}}
	out := []Issue{}
	for {
		q.Set("startAt", strconv.Itoa(len(out)))
		var res struct {
			Issues []map[string]any
			Total  int
			IsLast bool
		}
		if err := c.Request(ctx, "GET", path+"?"+q.Encode(), nil, &res); err != nil {
			return nil, err
		}
		for _, raw := range res.Issues {
			out = append(out, c.mapIssue(raw, siteID, siteName))
		}
		if res.IsLast || len(res.Issues) == 0 || res.Total > 0 && len(out) >= res.Total || res.Total == 0 && len(res.Issues) < 100 {
			return out, nil
		}
	}
}
func (c Client) Rank(ctx context.Context, key, before, after string, field int) error {
	if !validID.MatchString(key) || (before == "") == (after == "") {
		return errors.New("Choose a neighboring Jira issue")
	}
	payload := map[string]any{"issues": []string{key}}
	if before != "" {
		payload["rankBeforeIssue"] = before
	} else {
		payload["rankAfterIssue"] = after
	}
	if field > 0 {
		payload["rankCustomFieldId"] = field
	}
	return c.Request(ctx, "PUT", "/rest/agile/1.0/issue/rank", payload, nil)
}
func (c Client) EditFields(ctx context.Context, key string) (map[string]any, error) {
	return c.editFields(ctx, key, nil)
}

func (c Client) editFields(ctx context.Context, key string, original *any) (map[string]any, error) {
	if !validID.MatchString(key) {
		return nil, errors.New("Invalid issue key")
	}
	path := c.apiPrefix() + "/issue/" + url.PathEscape(key)
	var res struct {
		Fields   map[string]any
		Editmeta struct{ Fields map[string]map[string]any }
	}
	if err := c.Request(ctx, "GET", path+"?expand=editmeta&fields=*all", nil, &res); err != nil {
		return nil, err
	}
	if res.Editmeta.Fields == nil {
		if err := c.Request(ctx, "GET", path+"/editmeta", nil, &res.Editmeta); err != nil {
			return nil, err
		}
	}
	if original != nil {
		*original = res.Fields["description"]
	}
	out := map[string]any{}
	for k, meta := range res.Editmeta.Fields {
		ops, _ := meta["operations"].([]any)
		operations := make([]string, 0, len(ops))
		for _, op := range ops {
			if name, ok := op.(string); ok && (name == "set" || name == "add" || name == "remove") {
				operations = append(operations, name)
			}
		}
		if ops == nil {
			operations = []string{"set"}
		}
		editable := containsOperation(operations, "set") || supportsCollectionOperations(meta, operations)
		meta["operations"] = operations
		meta["editable"] = editable
		if !editable {
			meta["readOnlyReason"] = "unsupported"
			if len(ops) == 0 {
				meta["readOnlyReason"] = "unavailable"
			}
		}
		value := res.Fields[k]
		if k == "description" || k == "environment" || strings.HasSuffix(asStr(asMap(meta["schema"])["custom"]), ":textarea") {
			if _, plain := value.(string); !plain {
				value = parseDescription(value)
			}
			meta["multiline"] = true
			if k == "description" {
				meta["wiki"] = c.AuthType == "server"
			}
		}
		meta["current"] = value
		out[k] = meta
	}
	return out, nil
}

func containsOperation(operations []string, selected string) bool {
	for _, operation := range operations {
		if operation == selected {
			return true
		}
	}
	return false
}

func supportsCollectionOperations(meta map[string]any, operations []string) bool {
	schema := asMap(meta["schema"])
	if asStr(schema["type"]) != "array" || !containsOperation(operations, "add") && !containsOperation(operations, "remove") {
		return false
	}
	switch asStr(schema["items"]) {
	case "string", "user", "option", "component", "version":
		return true
	default:
		return false
	}
}
