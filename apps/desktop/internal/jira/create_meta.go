package jira

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

var ErrCreateDenied = errors.New("You do not have permission to create issues in this project. Choose another project or ask a Jira administrator for the “Create Issues” permission.")

func responseStatus(err error) int {
	var status *tracker.HTTPStatusError
	if errors.As(err, &status) {
		return status.StatusCode
	}
	return 0
}

func (c Client) createMetaPage(ctx context.Context, path string) ([]map[string]any, error) {
	rows := []map[string]any{}
	for {
		var res struct {
			Values     []map[string]any `json:"values"`
			IssueTypes []map[string]any `json:"issueTypes"`
			Fields     []map[string]any `json:"fields"`
			Total      int              `json:"total"`
			IsLast     bool             `json:"isLast"`
			Last       bool             `json:"last"`
		}
		if err := c.Request(ctx, http.MethodGet, path+"?maxResults=100&startAt="+strconv.Itoa(len(rows)), nil, &res); err != nil {
			return nil, err
		}
		page := append(append(res.Values, res.IssueTypes...), res.Fields...)
		rows = append(rows, page...)
		if res.IsLast || res.Last || len(page) == 0 || len(rows) >= res.Total {
			return rows, nil
		}
	}
}

func (c Client) legacyCreateMeta(ctx context.Context, project, issueType string) ([]map[string]any, error) {
	query := url.Values{}
	if _, err := strconv.Atoi(project); err == nil {
		query.Set("projectIds", project)
	} else {
		query.Set("projectKeys", project)
	}
	if issueType != "" {
		query.Set("issuetypeIds", issueType)
		query.Set("expand", "projects.issuetypes.fields")
	}
	var res struct {
		Projects []struct {
			IssueTypes []map[string]any `json:"issuetypes"`
		} `json:"projects"`
	}
	if err := c.Request(ctx, http.MethodGet, c.apiPrefix()+"/issue/createmeta?"+query.Encode(), nil, &res); err != nil {
		return nil, err
	}
	if len(res.Projects) == 0 {
		return nil, nil
	}
	return res.Projects[0].IssueTypes, nil
}

func (c Client) createDenied(ctx context.Context, project string) (bool, error) {
	query := url.Values{}
	if _, err := strconv.Atoi(project); err == nil {
		query.Set("projectId", project)
	} else {
		query.Set("projectKey", project)
	}
	if c.AuthType != "server" {
		query.Set("permissions", "CREATE_ISSUES")
	}
	var res struct {
		Permissions map[string]struct {
			HavePermission *bool `json:"havePermission"`
		} `json:"permissions"`
	}
	if err := c.Request(ctx, http.MethodGet, c.apiPrefix()+"/mypermissions?"+query.Encode(), nil, &res); err != nil {
		return false, err
	}
	allowed := res.Permissions["CREATE_ISSUES"].HavePermission
	return allowed != nil && !*allowed, nil
}

func (c Client) explainCreateMeta(ctx context.Context, project string, err error) error {
	switch responseStatus(err) {
	case http.StatusBadRequest, http.StatusForbidden, http.StatusNotFound:
		if denied, _ := c.createDenied(ctx, project); denied {
			return ErrCreateDenied
		}
	}
	return err
}

func (c Client) ListIssueTypes(ctx context.Context, projectKeyOrID string) ([]IssueType, error) {
	if !validID.MatchString(projectKeyOrID) {
		return nil, errors.New("Invalid project")
	}
	items, err := c.createMetaPage(ctx, c.apiPrefix()+"/issue/createmeta/"+projectKeyOrID+"/issuetypes")
	if c.AuthType == "server" && responseStatus(err) == http.StatusNotFound {
		if legacy, legacyErr := c.legacyCreateMeta(ctx, projectKeyOrID, ""); legacyErr == nil {
			items, err = legacy, nil
		}
	}
	if err != nil {
		return nil, c.explainCreateMeta(ctx, projectKeyOrID, err)
	}
	if len(items) == 0 {
		if denied, _ := c.createDenied(ctx, projectKeyOrID); denied {
			return nil, ErrCreateDenied
		}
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
	items, err := c.createMetaPage(ctx, c.apiPrefix()+"/issue/createmeta/"+projectKeyOrID+"/issuetypes/"+issueTypeID)
	if c.AuthType == "server" && responseStatus(err) == http.StatusNotFound {
		if types, legacyErr := c.legacyCreateMeta(ctx, projectKeyOrID, issueTypeID); legacyErr == nil && len(types) > 0 {
			items, err = nil, nil
			for key, raw := range asMap(types[0]["fields"]) {
				if field := asMap(raw); len(field) > 0 {
					field["fieldId"] = key
					items = append(items, field)
				}
			}
			slices.SortFunc(items, func(a, b map[string]any) int { return strings.Compare(asStr(a["fieldId"]), asStr(b["fieldId"])) })
		}
	}
	if err != nil {
		return nil, c.explainCreateMeta(ctx, projectKeyOrID, err)
	}
	out := make([]CreateField, 0, len(items))
	for _, item := range items {
		if field := mapCreateField(item, ""); field != nil {
			out = append(out, *field)
		}
	}
	return out, nil
}
