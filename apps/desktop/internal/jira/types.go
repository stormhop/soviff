package jira

type Project struct {
	ID       string `json:"id"`
	Key      string `json:"key"`
	Name     string `json:"name"`
	SiteID   string `json:"siteId,omitempty"`
	SiteName string `json:"siteName,omitempty"`
}

type SavedFilter struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	JQL         string `json:"jql,omitempty"`
	Description string `json:"description,omitempty"`
	Favourite   bool   `json:"favourite,omitempty"`
}

type IssueType struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	IconURL     string `json:"iconUrl,omitempty"`
	Subtask     bool   `json:"subtask,omitempty"`
}

type CreateFieldAllowedValue struct {
	ID    string `json:"id,omitempty"`
	Value string `json:"value,omitempty"`
	Name  string `json:"name,omitempty"`
}

type CreateFieldSchema struct {
	Type   string `json:"type,omitempty"`
	Items  string `json:"items,omitempty"`
	Custom string `json:"custom,omitempty"`
	System string `json:"system,omitempty"`
}

type CreateField struct {
	Key           string                    `json:"key"`
	Name          string                    `json:"name"`
	Required      bool                      `json:"required"`
	Schema        *CreateFieldSchema        `json:"schema,omitempty"`
	AllowedValues []CreateFieldAllowedValue `json:"allowedValues,omitempty"`
}

type User struct {
	AccountID   string `json:"accountId"`
	DisplayName string `json:"displayName"`
	Email       string `json:"email,omitempty"`
	AvatarURL   string `json:"avatarUrl,omitempty"`
}

type Attachment struct {
	ID       string `json:"id"`
	Filename string `json:"filename"`
	MIMEType string `json:"mimeType"`
	Size     int64  `json:"size"`
}

type Priority struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	IconURL string `json:"iconUrl,omitempty"`
}

type Status struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	CategoryKey  string `json:"categoryKey"`
	CategoryName string `json:"categoryName"`
	ColorName    string `json:"colorName,omitempty"`
}

type BoardColumn struct {
	Name      string   `json:"name"`
	StatusIDs []string `json:"statusIds"`
}

type ProjectStatusOrder struct {
	Rank              int           `json:"rank,omitempty"`
	StatusIDsByColumn [][]string    `json:"statusIdsByColumn"`
	Columns           []BoardColumn `json:"columns,omitempty"`
}

type Transition struct {
	ID     string        `json:"id"`
	Name   string        `json:"name"`
	To     Status        `json:"to"`
	Fields []CreateField `json:"fields,omitempty"`
}

type ParentRef struct {
	Key           string `json:"key"`
	Title         string `json:"title"`
	IssueTypeName string `json:"issueTypeName,omitempty"`
}

type Issue struct {
	ID                       string       `json:"id"`
	Key                      string       `json:"key"`
	SiteID                   string       `json:"siteId,omitempty"`
	SiteName                 string       `json:"siteName,omitempty"`
	Title                    string       `json:"title"`
	Description              string       `json:"description,omitempty"`
	URL                      string       `json:"url"`
	Project                  Project      `json:"project"`
	IssueType                IssueType    `json:"issueType"`
	Status                   Status       `json:"status"`
	Labels                   []string     `json:"labels"`
	Assignee                 *User        `json:"assignee,omitempty"`
	Reporter                 *User        `json:"reporter,omitempty"`
	Priority                 *Priority    `json:"priority,omitempty"`
	Parent                   *ParentRef   `json:"parent,omitempty"`
	Sprint                   string       `json:"sprint,omitempty"`
	StoryPoints              *float64     `json:"storyPoints,omitempty"`
	Epic                     *ParentRef   `json:"epic,omitempty"`
	Components               []string     `json:"components,omitempty"`
	FixVersions              []string     `json:"fixVersions,omitempty"`
	AffectsVersions          []string     `json:"affectsVersions,omitempty"`
	Resolution               string       `json:"resolution,omitempty"`
	Watchers                 int          `json:"watchers,omitempty"`
	Flagged                  bool         `json:"flagged,omitempty"`
	StatusSince              string       `json:"statusSince,omitempty"`
	TimeSpentSeconds         *int         `json:"timeSpentSeconds,omitempty"`
	OriginalEstimateSeconds  *int         `json:"originalEstimateSeconds,omitempty"`
	RemainingEstimateSeconds *int         `json:"remainingEstimateSeconds,omitempty"`
	UpdatedAt                string       `json:"updatedAt"`
	CreatedAt                string       `json:"createdAt"`
	Attachments              []Attachment `json:"attachments,omitempty"`
}

type Comment struct {
	ID        string `json:"id"`
	Body      string `json:"body"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt,omitempty"`
	User      *User  `json:"user,omitempty"`
}

type LabelOperations struct {
	Add    []string `json:"add,omitempty"`
	Remove []string `json:"remove,omitempty"`
}

type IssueUpdate struct {
	ExpectedDescription *string                    `json:"expectedDescription,omitempty"`
	Fields              map[string]any             `json:"fields,omitempty"`
	FieldOperations     map[string]FieldOperations `json:"fieldOperations,omitempty"`
	LabelOperations     *LabelOperations           `json:"labelOperations,omitempty"`
	Title               *string                    `json:"title,omitempty"`
	Description         *string                    `json:"description,omitempty"`
	Labels              *[]string                  `json:"labels,omitempty"`
	AssigneeAccountID   *string                    `json:"assigneeAccountId,omitempty"`
	ClearAssignee       bool                       `json:"clearAssignee,omitempty"`
	PriorityID          *string                    `json:"priorityId,omitempty"`
	ClearPriority       bool                       `json:"clearPriority,omitempty"`
	TransitionID        string                     `json:"transitionId,omitempty"`
	TransitionFields    map[string]any             `json:"transitionFields,omitempty"`
	TransitionComment   string                     `json:"transitionComment,omitempty"`
}

type FieldOperations struct {
	Add    []any `json:"add,omitempty"`
	Remove []any `json:"remove,omitempty"`
}

type CreateIssueArgs struct {
	SiteID        string         `json:"siteId,omitempty"`
	ProjectID     string         `json:"projectId"`
	IssueTypeID   string         `json:"issueTypeId"`
	Title         string         `json:"title"`
	Description   string         `json:"description,omitempty"`
	PriorityID    string         `json:"priorityId,omitempty"`
	AssigneeID    string         `json:"assigneeAccountId,omitempty"`
	Labels        []string       `json:"labels,omitempty"`
	CustomFields  map[string]any `json:"customFields,omitempty"`
	UserFieldKeys []string       `json:"userFieldKeys,omitempty"`
}

type CreateIssueResult struct {
	OK    bool   `json:"ok"`
	ID    string `json:"id,omitempty"`
	Key   string `json:"key,omitempty"`
	URL   string `json:"url,omitempty"`
	Error string `json:"error,omitempty"`
}

type MutationResult struct {
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
}

type CommentResult struct {
	OK      bool     `json:"ok"`
	ID      string   `json:"id,omitempty"`
	Comment *Comment `json:"comment,omitempty"`
	Error   string   `json:"error,omitempty"`
}
