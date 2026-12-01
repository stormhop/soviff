package model

type Comment struct {
	ID       string `json:"id"`
	Path     string `json:"path"`
	Line     int    `json:"line"`
	Side     string `json:"side"`
	Body     string `json:"body"`
	Quote    string `json:"quote"`
	Hash     string `json:"hash"`
	Resolved bool   `json:"resolved"`
}

type Notes struct {
	Comments []Comment         `json:"comments"`
	Viewed   map[string]string `json:"viewed"`
	Summary  string            `json:"summary"`
}

type Preferences struct {
	Repo   string   `json:"repo"`
	Recent []string `json:"recent"`
}
