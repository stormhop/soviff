package jira

import (
	"context"
	"errors"
	"net/url"
	"strings"
)

func (c Client) mapIssue(raw map[string]any, siteID, siteName string) Issue {
	key := asStr(raw["key"])
	fields := asMap(raw["fields"])
	attachments := mapAttachments(fields["attachment"])
	projMap := asMap(fields["project"])
	typeMap := asMap(fields["issuetype"])
	subtask, _ := typeMap["subtask"].(bool)

	labels := []string{}
	if rawLabels, ok := fields["labels"].([]any); ok {
		for _, rl := range rawLabels {
			if s := asStr(rl); s != "" {
				labels = append(labels, s)
			}
		}
	}

	var priority *Priority
	if pm := asMap(fields["priority"]); asStr(pm["id"]) != "" || asStr(pm["name"]) != "" {
		priority = &Priority{
			ID:      asStr(pm["id"]),
			Name:    asStr(pm["name"]),
			IconURL: asStr(pm["iconUrl"]),
		}
	}

	var parent *ParentRef
	if par := asMap(fields["parent"]); asStr(par["key"]) != "" {
		pf := asMap(par["fields"])
		parent = &ParentRef{
			Key:           asStr(par["key"]),
			Title:         asStr(pf["summary"]),
			IssueTypeName: asStr(asMap(pf["issuetype"])["name"]),
		}
	}

	var epic *ParentRef
	if em := asMap(fields["epic"]); asStr(em["key"]) != "" {
		title := asStr(em["name"])
		if title == "" {
			title = asStr(em["summary"])
		}
		epic = &ParentRef{Key: asStr(em["key"]), Title: title}
	}
	watchers := 0
	if n := asIntPtr(asMap(fields["watches"])["watchCount"]); n != nil {
		watchers = *n
	}
	flagged, _ := fields["flagged"].(bool)

	tt := asMap(fields["timetracking"])
	storyPoints := asFloatPtr(fields["customfield_10016"])
	if storyPoints == nil {
		storyPoints = asFloatPtr(fields["customfield_10026"])
	}

	return Issue{
		ID:          asStr(raw["id"]),
		Key:         key,
		SiteID:      siteID,
		SiteName:    siteName,
		Title:       asStr(fields["summary"]),
		Description: c.renderBody(fields["description"]),
		URL:         c.browseBase() + "/browse/" + url.PathEscape(key),
		Project: Project{
			ID:       asStr(projMap["id"]),
			Key:      asStr(projMap["key"]),
			Name:     asStr(projMap["name"]),
			SiteID:   siteID,
			SiteName: siteName,
		},
		IssueType: IssueType{
			ID:          asStr(typeMap["id"]),
			Name:        asStr(typeMap["name"]),
			Description: asStr(typeMap["description"]),
			IconURL:     asStr(typeMap["iconUrl"]),
			Subtask:     subtask,
		},
		Status:                   mapStatus(fields["status"]),
		Labels:                   labels,
		Assignee:                 mapUser(fields["assignee"]),
		Reporter:                 mapUser(fields["reporter"]),
		Priority:                 priority,
		Parent:                   parent,
		Sprint:                   extractSprintName(fields["customfield_10020"]),
		StoryPoints:              storyPoints,
		Epic:                     epic,
		Components:               namesOf(fields["components"]),
		FixVersions:              namesOf(fields["fixVersions"]),
		AffectsVersions:          namesOf(fields["versions"]),
		Resolution:               asStr(asMap(fields["resolution"])["name"]),
		Watchers:                 watchers,
		Flagged:                  flagged,
		StatusSince:              asStr(fields["statuscategorychangedate"]),
		TimeSpentSeconds:         asIntPtr(tt["timeSpentSeconds"]),
		OriginalEstimateSeconds:  asIntPtr(tt["originalEstimateSeconds"]),
		RemainingEstimateSeconds: asIntPtr(tt["remainingEstimateSeconds"]),
		UpdatedAt:                asStr(fields["updated"]),
		CreatedAt:                asStr(fields["created"]),
		Attachments:              attachments,
	}
}

func namesOf(raw any) []string {
	items, _ := raw.([]any)
	var names []string
	for _, item := range items {
		if name := asStr(asMap(item)["name"]); name != "" {
			names = append(names, name)
		}
	}
	return names
}

func extractSprintName(raw any) string {
	switch v := raw.(type) {
	case []any:
		var fallback string
		for _, item := range v {
			m := asMap(item)
			name := asStr(m["name"])
			if name == "" {
				continue
			}
			if strings.EqualFold(asStr(m["state"]), "active") {
				return name
			}
			fallback = name
		}
		return fallback
	case map[string]any:
		return asStr(v["name"])
	case string:
		return v
	default:
		return ""
	}
}

func mapStatus(raw any) Status {
	m := asMap(raw)
	cat := asMap(m["statusCategory"])
	return Status{
		ID:           asStr(m["id"]),
		Name:         asStr(m["name"]),
		CategoryKey:  asStr(cat["key"]),
		CategoryName: asStr(cat["name"]),
		ColorName:    asStr(cat["colorName"]),
	}
}

func userAvatarURL(avatars map[string]any) string {
	for _, size := range []string{"48x48", "32x32", "24x24", "16x16"} {
		if address := asStr(avatars[size]); address != "" {
			return address
		}
	}
	return ""
}

func mapUser(raw any) *User {
	m := asMap(raw)
	if len(m) == 0 {
		return nil
	}
	id := asStr(m["accountId"])
	if id == "" {
		id = asStr(m["name"])
	}
	if id == "" {
		id = asStr(m["key"])
	}
	displayName := asStr(m["displayName"])
	if id == "" && displayName == "" {
		return nil
	}
	return &User{
		AccountID:   id,
		DisplayName: displayName,
		Email:       asStr(m["emailAddress"]),
		AvatarURL:   userAvatarURL(asMap(m["avatarUrls"])),
	}
}

func mapCreateField(raw any, fallbackKey string) *CreateField {
	m := asMap(raw)
	if len(m) == 0 {
		return nil
	}
	key := asStr(m["fieldId"])
	if key == "" {
		key = asStr(m["key"])
	}
	if key == "" {
		key = fallbackKey
	}
	if key == "" {
		return nil
	}
	required, _ := m["required"].(bool)
	cf := &CreateField{
		Key:      key,
		Name:     asStr(m["name"]),
		Required: required,
	}
	if sm := asMap(m["schema"]); len(sm) > 0 {
		cf.Schema = &CreateFieldSchema{
			Type:   asStr(sm["type"]),
			Items:  asStr(sm["items"]),
			Custom: asStr(sm["custom"]),
			System: asStr(sm["system"]),
		}
	}
	if avs, ok := m["allowedValues"].([]any); ok && len(avs) > 0 {
		cf.AllowedValues = make([]CreateFieldAllowedValue, 0, len(avs))
		for _, av := range avs {
			am := asMap(av)
			cf.AllowedValues = append(cf.AllowedValues, CreateFieldAllowedValue{
				ID:    asStr(am["id"]),
				Value: asStr(am["value"]),
				Name:  asStr(am["name"]),
			})
		}
	}
	return cf
}

func (c Client) CreateIssueFull(ctx context.Context, args CreateIssueArgs) (CreateIssueResult, error) {
	title := strings.TrimSpace(args.Title)
	if title == "" {
		return CreateIssueResult{OK: false, Error: "Title is required"}, nil
	}
	if strings.TrimSpace(args.ProjectID) == "" || strings.TrimSpace(args.IssueTypeID) == "" {
		return CreateIssueResult{OK: false, Error: "Project and issue type are required"}, nil
	}
	fields := map[string]any{
		"project":   map[string]any{"id": args.ProjectID},
		"issuetype": map[string]any{"id": args.IssueTypeID},
		"summary":   title,
	}
	if desc := strings.TrimSpace(args.Description); desc != "" {
		fields["description"] = c.toBodyValue(desc)
	}
	if pid := strings.TrimSpace(args.PriorityID); pid != "" {
		fields["priority"] = map[string]any{"id": pid}
	}
	if aid := strings.TrimSpace(args.AssigneeID); aid != "" {
		fields["assignee"] = c.userRef(aid)
	}
	if len(args.Labels) > 0 {
		fields["labels"] = args.Labels
	}
	userFieldSet := map[string]bool{}
	for _, k := range args.UserFieldKeys {
		userFieldSet[k] = true
	}
	for k, v := range args.CustomFields {
		if k == "" || v == nil || v == "" {
			continue
		}
		if userFieldSet[k] {
			switch uv := v.(type) {
			case string:
				fields[k] = c.userRef(uv)
			case []any:
				refs := make([]any, 0, len(uv))
				for _, m := range uv {
					if ms, ok := m.(string); ok {
						refs = append(refs, c.userRef(ms))
					} else {
						refs = append(refs, m)
					}
				}
				fields[k] = refs
			default:
				fields[k] = v
			}
		} else {
			fields[k] = v
		}
	}
	var created struct {
		ID  string `json:"id"`
		Key string `json:"key"`
	}
	if err := c.Request(ctx, "POST", c.apiPrefix()+"/issue", map[string]any{"fields": fields}, &created); err != nil {
		return CreateIssueResult{OK: false, Error: err.Error()}, nil
	}
	return CreateIssueResult{
		OK:  true,
		ID:  created.ID,
		Key: created.Key,
		URL: c.browseBase() + "/browse/" + url.PathEscape(created.Key),
	}, nil
}

func (c Client) UpdateIssue(ctx context.Context, key string, updates IssueUpdate) error {
	if strings.TrimSpace(key) == "" {
		return errors.New("Issue key is required")
	}
	if updates.Labels != nil && updates.LabelOperations != nil {
		return errors.New("Pass labels or labelOperations, not both")
	}
	for name := range updates.FieldOperations {
		if _, ok := updates.Fields[name]; ok {
			return errors.New("Pass field replacement or fieldOperations for " + name)
		}
		if name == "labels" && (updates.Labels != nil || updates.LabelOperations != nil) {
			return errors.New("Pass only one labels update operation")
		}
	}
	issueBase := c.apiPrefix() + "/issue/" + url.PathEscape(key)
	fields := map[string]any{}
	fieldUpdates := map[string]any{}
	if len(updates.Fields) > 0 || len(updates.FieldOperations) > 0 {
		var original any
		editable, err := c.editFields(ctx, key, &original)
		if err != nil {
			return err
		}
		for name, v := range updates.Fields {
			meta, ok := editable[name].(map[string]any)
			if !ok {
				return errors.New("Field is no longer editable: " + name)
			}
			if allowed, _ := meta["editable"].(bool); !allowed {
				return errors.New("Field is no longer editable: " + name)
			}
			operations, _ := meta["operations"].([]string)
			if !containsOperation(operations, "set") {
				return errors.New("Field does not support replacing its value: " + name)
			}
			if name == "description" && updates.ExpectedDescription != nil {
				if *updates.ExpectedDescription != asStr(meta["current"]) {
					return errors.New("The description changed in Jira. Reload it before saving.")
				}
				if v != nil {
					if _, ok := v.(string); !ok {
						return errors.New("Invalid description")
					}
				}
				if strings.TrimSpace(asStr(v)) == "" {
					if meta["required"] == true {
						return errors.New("Description is required")
					}
					v = nil
				} else if c.AuthType != "server" {
					v = descriptionDocument(asStr(v), original)
				}
			} else if text, ok := v.(string); ok && meta["multiline"] == true {
				v = c.toBodyValue(text)
			}
			if c.AuthType == "server" {
				v = serverFieldValue(v)
			}
			fields[name] = v
		}
		for name, operation := range updates.FieldOperations {
			meta, ok := editable[name].(map[string]any)
			if !ok {
				return errors.New("Field is no longer editable: " + name)
			}
			if allowed, _ := meta["editable"].(bool); !allowed {
				return errors.New("Field is no longer editable: " + name)
			}
			allowed, _ := meta["operations"].([]string)
			items := make([]map[string]any, 0, len(operation.Add)+len(operation.Remove))
			if len(operation.Add) > 0 && !containsOperation(allowed, "add") {
				return errors.New("Field does not support adding values: " + name)
			}
			if len(operation.Remove) > 0 && !containsOperation(allowed, "remove") {
				return errors.New("Field does not support removing values: " + name)
			}
			for _, value := range operation.Add {
				if c.AuthType == "server" {
					value = serverFieldValue(value)
				}
				items = append(items, map[string]any{"add": value})
			}
			for _, value := range operation.Remove {
				if c.AuthType == "server" {
					value = serverFieldValue(value)
				}
				items = append(items, map[string]any{"remove": value})
			}
			if len(items) > 0 {
				fieldUpdates[name] = items
			}
		}
	}
	if updates.Title != nil {
		fields["summary"] = strings.TrimSpace(*updates.Title)
	}
	if updates.Description != nil {
		if strings.TrimSpace(*updates.Description) == "" {
			fields["description"] = nil
		} else {
			fields["description"] = c.toBodyValue(strings.TrimSpace(*updates.Description))
		}
	}
	if updates.Labels != nil {
		fields["labels"] = *updates.Labels
	}
	if updates.ClearPriority {
		fields["priority"] = nil
	} else if updates.PriorityID != nil {
		if strings.TrimSpace(*updates.PriorityID) == "" {
			fields["priority"] = nil
		} else {
			fields["priority"] = map[string]any{"id": strings.TrimSpace(*updates.PriorityID)}
		}
	}
	labelOps := []map[string]string{}
	if updates.LabelOperations != nil {
		for _, a := range updates.LabelOperations.Add {
			if strings.TrimSpace(a) != "" {
				labelOps = append(labelOps, map[string]string{"add": strings.TrimSpace(a)})
			}
		}
		for _, r := range updates.LabelOperations.Remove {
			if strings.TrimSpace(r) != "" {
				labelOps = append(labelOps, map[string]string{"remove": strings.TrimSpace(r)})
			}
		}
	}
	if len(labelOps) > 0 {
		fieldUpdates["labels"] = labelOps
	}
	if len(fields) > 0 || len(fieldUpdates) > 0 {
		payload := map[string]any{}
		if len(fields) > 0 {
			payload["fields"] = fields
		}
		if len(fieldUpdates) > 0 {
			payload["update"] = fieldUpdates
		}
		if err := c.Request(ctx, "PUT", issueBase, payload, nil); err != nil {
			return err
		}
	}
	if updates.ClearAssignee {
		if err := c.Request(ctx, "PUT", issueBase+"/assignee", c.userRef(""), nil); err != nil {
			return err
		}
	} else if updates.AssigneeAccountID != nil {
		if err := c.Request(ctx, "PUT", issueBase+"/assignee", c.userRef(strings.TrimSpace(*updates.AssigneeAccountID)), nil); err != nil {
			return err
		}
	}
	if strings.TrimSpace(updates.TransitionID) != "" {
		trBody := map[string]any{
			"transition": map[string]any{"id": strings.TrimSpace(updates.TransitionID)},
		}
		if len(updates.TransitionFields) > 0 {
			if c.AuthType == "server" {
				for key, v := range updates.TransitionFields {
					updates.TransitionFields[key] = serverFieldValue(v)
				}
			}
			trBody["fields"] = updates.TransitionFields
		}
		if comment := strings.TrimSpace(updates.TransitionComment); comment != "" {
			trBody["update"] = map[string]any{
				"comment": []any{
					map[string]any{"add": map[string]any{"body": c.toBodyValue(comment)}},
				},
			}
		}
		if err := c.Request(ctx, "POST", issueBase+"/transitions", trBody, nil); err != nil {
			return err
		}
	}
	return nil
}

func (c Client) AddIssueComment(ctx context.Context, key, body string) (Comment, error) {
	if strings.TrimSpace(key) == "" || strings.TrimSpace(body) == "" {
		return Comment{}, errors.New("Issue key and comment body are required")
	}
	var raw map[string]any
	err := c.Request(ctx, "POST", c.apiPrefix()+"/issue/"+url.PathEscape(key)+"/comment", map[string]any{
		"body": c.toBodyValue(strings.TrimSpace(body)),
	}, &raw)
	if err != nil {
		return Comment{}, err
	}
	return Comment{
		ID:        asStr(raw["id"]),
		Body:      c.renderBody(raw["body"]),
		CreatedAt: asStr(raw["created"]),
		UpdatedAt: asStr(raw["updated"]),
		User:      mapUser(raw["author"]),
	}, nil
}

func serverFieldValue(value any) any {
	switch v := value.(type) {
	case map[string]any:
		if id, ok := v["accountId"].(string); ok {
			return map[string]any{"name": id}
		}
	case []any:
		for i, item := range v {
			v[i] = serverFieldValue(item)
		}
	}
	return value
}
