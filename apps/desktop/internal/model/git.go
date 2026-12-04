package model

type Query struct {
	Repo string `json:"repo"`
	Mode string `json:"mode"`
	Base string `json:"base"`
	Head string `json:"head"`
	Path string `json:"path"`
}

type Commit struct {
	Hash      string `json:"hash"`
	ShortHash string `json:"shortHash"`
	Subject   string `json:"subject"`
	Author    string `json:"author"`
	Date      string `json:"date"`
}

type File struct {
	Submodule    bool   `json:"submodule,omitempty"`
	Path         string `json:"path"`
	Status       string `json:"status"`
	PreviousPath string `json:"previousPath,omitempty"`
	Added        int    `json:"added,omitempty"`
	Deleted      int    `json:"deleted,omitempty"`
	Binary       bool   `json:"binary,omitempty"`
}

type Snapshot struct {
	Repo     string   `json:"repo"`
	Branch   string   `json:"branch"`
	Head     string   `json:"head"`
	Base     string   `json:"base"`
	Target   string   `json:"target"`
	Files    []File   `json:"files"`
	Branches []string `json:"branches"`
}

type History struct {
	Commits []Commit `json:"commits"`
	Refs    []string `json:"refs"`
}

type LineKind string

const (
	LineKindContext LineKind = "context"
	LineKindAdd     LineKind = "add"
	LineKindDelete  LineKind = "delete"
	LineKindMeta    LineKind = "meta"
	LineKindHunk    LineKind = "hunk"
)

type Line struct {
	Kind LineKind `json:"kind"`
	Text string   `json:"text"`
	Old  int      `json:"old"`
	New  int      `json:"new"`
}

type Diff struct {
	Lines          []Line   `json:"lines"`
	Metadata       []string `json:"metadata,omitempty"`
	Hash           string   `json:"hash"`
	Binary         bool     `json:"binary"`
	CanSelectHunks bool     `json:"canSelectHunks,omitempty"`
	CanEdit        bool     `json:"canEdit,omitempty"`
	Added          int      `json:"added"`
	Deleted        int      `json:"deleted"`
}

type GitAction struct {
	ExpectedHead       *string  `json:"expectedHead"`
	ExpectedIndex      *string  `json:"expectedIndex"`
	ExpectedBranch     *string  `json:"expectedBranch"`
	AuthorName         string   `json:"authorName"`
	AuthorEmail        string   `json:"authorEmail"`
	Hash               string   `json:"hash"`
	HunkIndex          *int     `json:"hunkIndex"`
	Message            string   `json:"message"`
	Amend              bool     `json:"amend,omitempty"`
	Remote             string   `json:"remote"`
	RemoteURL          string   `json:"remoteURL"`
	Destination        string   `json:"destination"`
	ExpectedRemoteURLs []string `json:"expectedRemoteURLs"`
}

type LineEdit struct {
	Start         int     `json:"start"`
	End           int     `json:"end"`
	FileHash      string  `json:"fileHash"`
	Replacement   *string `json:"replacement"`
	Stage         bool    `json:"stage"`
	IndexPreview  bool    `json:"indexPreview"`
	KeepBlankLine bool    `json:"keepBlankLine"`
}
