package github

type PullDetail struct {
	HeadRepo          string            `json:"headRepo"`
	Owner             string            `json:"owner"`
	AuthorAssociation string            `json:"authorAssociation"`
	Commits           int               `json:"commits"`
	ChangedFiles      int               `json:"changedFiles"`
	Additions         int               `json:"additions"`
	Deletions         int               `json:"deletions"`
	ConversationCount int               `json:"conversationCount"`
	MergeState        string            `json:"mergeState"`
	Decision          string            `json:"decision"`
	MergeMethods      []string          `json:"mergeMethods"`
	DefaultMethod     string            `json:"defaultMethod"`
	CanMerge          bool              `json:"canMerge"`
	InQueue           bool              `json:"inQueue"`
	CanWrite          bool              `json:"canWrite"`
	CanClose          bool              `json:"canClose"`
	CanReopen         bool              `json:"canReopen"`
	CanUpdate         bool              `json:"canUpdate"`
	CanAssign         bool              `json:"canAssign"`
	CanLabel          bool              `json:"canLabel"`
	IsAuthor          bool              `json:"isAuthor"`
	Requested         []string          `json:"requested"`
	Participants      []string          `json:"participants"`
	ReviewStates      map[string]string `json:"reviewStates"`
	Checks            []Check           `json:"checks"`
	Issues            []LinkedIssue     `json:"issues"`
	Events            []PullEvent       `json:"events"`
	Reactions         []Reaction        `json:"reactions,omitempty"`
	Truncated         bool              `json:"truncated,omitempty"`
}

type PullEvent struct {
	Kind  string `json:"kind"`
	Actor string `json:"actor,omitempty"`
	At    string `json:"at"`
	Ref   string `json:"ref,omitempty"`
	Text  string `json:"text,omitempty"`
}

type LinkedIssue struct {
	Number int    `json:"number"`
	Title  string `json:"title"`
	URL    string `json:"url"`
	State  string `json:"state"`
}

type Reaction struct {
	Content string `json:"content"`
	Mine    bool   `json:"mine"`
	Count   int    `json:"count"`
}
