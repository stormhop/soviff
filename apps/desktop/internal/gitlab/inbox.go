package gitlab

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
)

func Run(ctx context.Context, args ...string) ([]byte, error) { return run(ctx, "", args...) }

type MergeRequestFilter struct {
	reviewerID   int
	PerPage      int    `json:"-"`
	State        string `json:"state"`
	Author       string `json:"author"`
	Assignee     string `json:"assignee"`
	Reviewer     string `json:"reviewer"`
	Labels       string `json:"labels"`
	Milestone    string `json:"milestone"`
	SourceBranch string `json:"sourceBranch"`
	TargetBranch string `json:"targetBranch"`
	Draft        *bool  `json:"draft"`
	OrderBy      string `json:"orderBy"`
	Sort         string `json:"sort"`
}

type participant struct {
	Username  string `json:"username"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatar_url"`
}

func (user participant) addTo(task *github.Task) {
	if user.Username == "" || user.AvatarURL == "" && user.Name == "" {
		return
	}
	if task.Participants == nil {
		task.Participants = make(map[string]github.Participant)
	}
	profile := task.Participants[user.Username]
	if user.Name != "" {
		profile.Name = user.Name
	}
	if user.AvatarURL != "" {
		profile.AvatarURL = user.AvatarURL
	}
	task.Participants[user.Username] = profile
}

func (filter *MergeRequestFilter) ResolveReviewer(ctx context.Context) error {
	if filter.reviewerID > 0 {
		return nil
	}
	data, err := Run(ctx, "api", "user")
	if err != nil {
		return err
	}
	var user struct{ ID int }
	if err := json.Unmarshal(data, &user); err != nil {
		return err
	}
	if user.ID <= 0 {
		return errors.New("GitLab did not return the signed-in user")
	}
	filter.reviewerID = user.ID
	return nil
}

func MergeRequests(ctx context.Context, repo, scope, search string, page int, filter MergeRequestFilter) ([]github.Task, error) {
	switch filter.State {
	case "", "open":
		filter.State = "opened"
	case "opened", "merged", "closed", "all":
	default:
		return nil, errors.New("Invalid merge request state")
	}
	switch filter.OrderBy {
	case "", "updated_at", "created_at", "title":
	default:
		return nil, errors.New("Invalid merge request order")
	}
	switch filter.Sort {
	case "", "asc", "desc":
	default:
		return nil, errors.New("Invalid merge request sort direction")
	}
	if scope == "review" && filter.Reviewer != "" || scope == "author" && filter.Author != "" || scope == "assigned" && filter.Assignee != "" {
		return nil, errors.New("Select a single filter for the same role")
	}
	return listInbox(ctx, repo, scope, search, page, false, filter)
}

func Inbox(ctx context.Context, repo, scope, search string, page int, issues bool, filter github.IssueFilter) ([]github.Task, error) {
	return listInbox(ctx, repo, scope, search, page, issues, MergeRequestFilter{
		State: filter.State, Assignee: filter.Assignee, Labels: filter.Label, PerPage: filter.PerPage,
		Author: filter.Author, Milestone: filter.Milestone, OrderBy: filter.OrderBy, Sort: filter.Sort,
	})
}

func listInbox(ctx context.Context, repo, scope, search string, page int, issues bool, filter MergeRequestFilter) ([]github.Task, error) {
	resource, kind, prefix := "merge_requests", "MR", "!"
	if issues {
		resource, kind, prefix = "issues", "Issue", "#"
	}
	path := resource
	if repo != "" {
		path = endpoint(repo) + path
	}
	state := filter.State
	if state == "open" {
		state = "opened"
	}
	q := url.Values{"scope": {"all"}, "state": {state}, "order_by": {"updated_at"}, "per_page": {strconv.Itoa(cmp.Or(filter.PerPage, 30))}, "page": {strconv.Itoa(page)}}
	for name, value := range map[string]string{
		"author_username":   strings.TrimPrefix(filter.Author, "@"),
		"reviewer_username": strings.TrimPrefix(filter.Reviewer, "@"),
		"labels":            filter.Labels, "milestone": filter.Milestone,
		"source_branch": filter.SourceBranch, "target_branch": filter.TargetBranch,
		"order_by": filter.OrderBy, "sort": filter.Sort, "search": search,
	} {
		if value != "" {
			q.Set(name, value)
		}
	}
	if filter.Assignee != "" {
		if issues {
			q.Set("assignee_username", strings.TrimPrefix(filter.Assignee, "@"))
		} else {
			q.Add("assignee_username[]", strings.TrimPrefix(filter.Assignee, "@"))
		}
	}
	if !issues {
		q.Set("with_labels_details", "true")
	}
	if repo != "" && strings.HasPrefix(search, prefix) {
		if iid, err := strconv.ParseUint(search[1:], 10, 63); err == nil && iid > 0 {
			q.Del("search")
			q.Set("iids[]", strconv.FormatUint(iid, 10))
		}
	}
	if filter.Draft != nil && !issues {
		q.Set("draft", strconv.FormatBool(*filter.Draft))
	}
	legacyDraftFilter := false
	switch scope {
	case "assigned":
		q.Set("scope", "assigned_to_me")
	case "author":
		q.Set("scope", "created_by_me")
	case "review":
		if err := filter.ResolveReviewer(ctx); err != nil {
			return nil, err
		}
		q.Set("reviewer_id", strconv.Itoa(filter.reviewerID))
	}
	raw, err := Run(ctx, "api", path+"?"+q.Encode())
	if err != nil && filter.Draft != nil && !issues && draftFilterUnsupported(err) {
		legacyDraftFilter = true
		q.Del("draft")
		q.Set("wip", map[bool]string{true: "yes", false: "no"}[*filter.Draft])
		raw, err = Run(ctx, "api", path+"?"+q.Encode())
	}
	if err != nil {
		return nil, err
	}
	var items []inboxItem
	if err = json.Unmarshal(raw, &items); err != nil {
		return nil, err
	}
	if !legacyDraftFilter && filter.Draft != nil && !issues && draftFilterMismatch(items, *filter.Draft) {
		legacyDraftFilter = true
		q.Del("draft")
		q.Set("wip", map[bool]string{true: "yes", false: "no"}[*filter.Draft])
		raw, err = Run(ctx, "api", path+"?"+q.Encode())
		if err != nil {
			return nil, err
		}
		if err = json.Unmarshal(raw, &items); err != nil {
			return nil, err
		}
	}
	if legacyDraftFilter && filter.Draft != nil {
		filtered := items[:0]
		for _, item := range items {
			if (item.Draft || item.WIP) == *filter.Draft {
				filtered = append(filtered, item)
			}
		}
		items = filtered
	}
	rows := make([]github.Task, 0, len(items))
	for _, v := range items {
		name, _, ok := strings.Cut(v.References.Full, prefix)
		if !ok {
			u, e := url.Parse(v.URL)
			if e != nil {
				return nil, e
			}
			name, _, _ = strings.Cut(strings.TrimPrefix(u.Path, "/"), "/-/"+resource+"/")
		}
		t := v.task(name, prefix, kind)
		rows = append(rows, t)
	}
	return rows, nil
}

type inboxLabel struct {
	Name        string
	Color       string
	Description *string
}

func (l *inboxLabel) UnmarshalJSON(raw []byte) error {
	if len(raw) > 0 && raw[0] == '"' {
		return json.Unmarshal(raw, &l.Name)
	}
	type label inboxLabel
	return json.Unmarshal(raw, (*label)(l))
}

type inboxItem struct {
	item
	Labels     []inboxLabel `json:"labels"`
	Author     participant
	References struct{ Full string }
	Target     string `json:"target_branch"`
	Created    string `json:"created_at"`
	Conflicts  bool   `json:"has_conflicts"`
	Milestone  *struct {
		ID    int64
		Title string
	}
	Notes *int `json:"user_notes_count"`
	WIP   bool `json:"work_in_progress"`
}

func draftFilterUnsupported(err error) bool {
	if err == nil {
		return false
	}
	text := strings.ToLower(err.Error())
	return strings.Contains(text, "400 bad request") || strings.Contains(text, "http 400") ||
		strings.Contains(text, "unknown parameter: draft") || strings.Contains(text, "unknown attribute: draft") ||
		strings.Contains(text, "unrecognized parameter: draft") || strings.Contains(text, "draft is not permitted")
}

func draftFilterMismatch(items []inboxItem, draft bool) bool {
	for _, item := range items {
		if (item.Draft || item.WIP) != draft {
			return true
		}
	}
	return false
}

func (v inboxItem) task(name, prefix, kind string) github.Task {
	t := github.Task{Provider: "GitLab", Repo: name, Author: v.Author.Username, Number: v.IID, ID: prefix + strconv.Itoa(v.IID), Title: v.Title, URL: v.URL, Body: v.Description, State: v.State, Updated: v.Updated, Kind: kind, Branch: v.Branch}
	for _, label := range v.Labels {
		if label.Name == "" {
			continue
		}
		t.Labels = append(t.Labels, label.Name)
		if label.Color != "" {
			if t.LabelColors == nil {
				t.LabelColors = make(map[string]string)
			}
			t.LabelColors[label.Name] = strings.TrimPrefix(label.Color, "#")
		}
	}
	if (v.Draft || v.WIP) && (v.State == "opened" || v.State == "open" || v.State == "") {
		t.State = "Draft"
	}
	for _, a := range v.Assignees {
		t.Assignees = append(t.Assignees, a.Username)
	}
	t.Created = v.Created
	if kind == "MR" {
		t.TargetBranch = v.Target
		t.Conflicts = v.Conflicts
		t.NotesCount = v.Notes
		if v.Milestone != nil {
			t.Milestone = v.Milestone.Title
		}
		v.Author.addTo(&t)
		for _, user := range v.Assignees {
			user.addTo(&t)
		}
		for _, user := range v.Reviewers {
			t.Reviewers = append(t.Reviewers, user.Username)
			user.addTo(&t)
		}
	}
	if v.Pipeline != nil {
		t.Checks = v.Pipeline.Status
		t.PipelineID = v.Pipeline.ID
	}
	return t
}
