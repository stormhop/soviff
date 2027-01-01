package remote

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"sync"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

const (
	MaxUploads     = 6
	MaxUpload      = 1 << 20
	maxUploadTotal = 3 << 20
)

type Agents interface {
	RemoteProviders(string) ([]model.Provider, error)
	ExecuteRemote(context.Context, string, Command) Result
}

type WorkspaceService interface {
	RemoteView(context.Context, string, View) (any, error)
}
type View struct {
	Kind      string `json:"kind"`
	Workspace string `json:"workspace"`
	Path      string `json:"path"`
	Mode      string `json:"mode"`
	Offset    int    `json:"offset"`
	Version   string `json:"version"`
	Hash      string `json:"hash"`
}
type Upload struct {
	Name string `json:"name"`
	Data string `json:"data"`
}
type Command struct {
	Uploads   []Upload `json:"uploads,omitempty"`
	Path      string   `json:"path"`
	Version   string   `json:"version"`
	Hash      string   `json:"hash"`
	Line      int      `json:"line"`
	Remote    string   `json:"remote"`
	ID        string   `json:"id"`
	Session   string   `json:"session"`
	Action    string   `json:"action"`
	Workspace string   `json:"workspace"`
	Provider  string   `json:"provider"`
	Branch    string   `json:"branch"`
	Mode      string   `json:"mode"`
	Thread    string   `json:"thread"`
	Turn      string   `json:"turn"`
	Approval  string   `json:"approval"`
	Text      string   `json:"text"`
	Model     string   `json:"model,omitempty"`
	Effort    string   `json:"effort,omitempty"`
	NextMode  string   `json:"nextMode,omitempty"`
}

type Result struct {
	State    string `json:"state"`
	Thread   string `json:"thread,omitempty"`
	Decision string `json:"decision,omitempty"`
	Unsent   bool   `json:"unsent,omitempty"`
}

type receipt struct {
	digest [32]byte
	result Result
}
type ledger struct {
	mu      sync.Mutex
	records map[string]receipt
}

var commandID = regexp.MustCompile(`^[a-zA-Z0-9_-]{20,64}$`)

func (s *session) can(permission Permission) bool {
	if s.agents == nil {
		return false
	}
	switch permission {
	case Review:
		return s.Files
	case Git:
		return s.Files && s.Git
	case WriteFiles:
		return s.Files && s.Edit
	case ControlAgent:
		return s.Permission == "control" || s.Permission == "both"
	case Approve:
		return s.Permission == "requests" || s.Permission == "both"
	}
	return false
}

func (l *ledger) lookup(id string) Result {
	l.mu.Lock()
	defer l.mu.Unlock()
	if value, ok := l.records[id]; ok {
		return value.result
	}
	return Result{State: "unknown"}
}

func (s *session) execute(cmd Command) Result {
	if !commandID.MatchString(cmd.ID) || cmd.Session != s.streamID || s.ctx.Err() != nil {
		return Result{State: "denied"}
	}
	if len(cmd.Uploads) > 0 {
		if !s.Attachments || !s.can(ControlAgent) || cmd.Action != "create" && cmd.Action != "send" && cmd.Action != "queue" && cmd.Action != "steer" || len(cmd.Uploads) > MaxUploads {
			return Result{State: "denied"}
		}
		total := 0
		for _, file := range cmd.Uploads {
			total += len(file.Data)
			if len(file.Data) > base64.StdEncoding.EncodedLen(MaxUpload) || len(file.Name) > 255 {
				return Result{State: "denied"}
			}
		}
		if total > base64.StdEncoding.EncodedLen(maxUploadTotal)+4*MaxUploads {
			return Result{State: "denied"}
		}
	}
	if cmd.Model != "" || cmd.Effort != "" || cmd.NextMode != "" {
		if cmd.Action != "create" && cmd.Action != "send" && cmd.Action != "queue" {
			return Result{State: "invalid"}
		}
		if cmd.NextMode != "" && cmd.NextMode != "ask" && !s.Modes {
			return Result{State: "denied"}
		}
	}
	permission := ControlAgent
	switch cmd.Action {
	case "note":
		permission = Review
	case "save":
		permission = WriteFiles
	case "stage", "unstage", "commit", "push":
		permission = Git
	case "allow", "deny":
		permission = Approve
		if cmd.Approval == "" || cmd.Text != "" || cmd.Turn == "" {
			return Result{State: "invalid"}
		}
	case "create":
		cmd.Text = strings.TrimSpace(cmd.Text)
		if cmd.Thread != "" || cmd.Turn != "" || strings.HasPrefix(cmd.Text, "/") || len(cmd.Text) > 64000 || cmd.Text == "" && len(cmd.Uploads) > 0 {
			return Result{State: "invalid"}
		}
	case "send", "queue", "steer":
		cmd.Text = strings.TrimSpace(cmd.Text)
		if cmd.Text == "" || strings.HasPrefix(cmd.Text, "/") || len(cmd.Text) > 64000 {
			return Result{State: "invalid"}
		}
	case "stop":
		if cmd.Turn == "" || cmd.Text != "" {
			return Result{State: "invalid"}
		}
	default:
		return Result{State: "invalid"}
	}
	if !s.can(permission) {
		return Result{State: "denied"}
	}
	if permission == Review || permission == WriteFiles || permission == Git {
		if cmd.Workspace == "" || cmd.Version == "" || cmd.Thread != "" || cmd.Approval != "" || cmd.Provider != "" {
			return Result{State: "invalid"}
		}
	} else if cmd.Provider == "" || cmd.Workspace == "" || cmd.Action != "create" && cmd.Thread == "" || permission != Approve && cmd.Approval != "" {
		return Result{State: "invalid"}
	}
	data, _ := json.Marshal(cmd)
	digest := sha256.Sum256(data)
	l := &s.commands
	l.mu.Lock()
	if prev, ok := l.records[cmd.ID]; ok {
		l.mu.Unlock()
		if prev.digest != digest {
			return Result{State: "conflict"}
		}
		return prev.result
	}
	if len(l.records) >= 1024 {
		l.mu.Unlock()
		return Result{State: "limit"}
	}
	if l.records == nil {
		l.records = make(map[string]receipt)
	}
	l.records[cmd.ID] = receipt{digest, Result{State: "pending"}}
	l.mu.Unlock()
	result := s.agents.ExecuteRemote(s.ctx, s.Project, cmd)
	l.mu.Lock()
	l.records[cmd.ID] = receipt{digest, result}
	l.mu.Unlock()
	return result
}

type option struct {
	Repository string `json:"repository,omitempty"`
	Shared     bool   `json:"shared,omitempty"`
	Owner      string `json:"owner,omitempty"`
	ID         string `json:"id"`
	Name       string `json:"name"`
	Steer      bool   `json:"steer,omitempty"`
	Interrupt  bool   `json:"interrupt,omitempty"`
}
type options struct {
	Agents     []option `json:"agents"`
	Workspaces []option `json:"workspaces"`
}

func (h handler) options(s *session) (options, error) {
	result := options{Agents: []option{}, Workspaces: []option{}}
	if s.can(ControlAgent) {
		providers, err := s.agents.RemoteProviders(s.Project)
		if err != nil {
			return result, err
		}
		for _, p := range providers {
			if p.Ready {
				result.Agents = append(result.Agents, option{ID: p.ID, Name: p.Name, Steer: p.Kind == "codex" || p.Kind == "claude", Interrupt: p.Capabilities.Interrupt})
			}
		}
	}
	tasks := map[string]bool{}
	names := map[string]string{}
	filter := s.Project
	if s.Project == store.ApplicationScope {
		filter = ""
		projects, err := h.db.Projects()
		if err != nil {
			return result, err
		}
		for _, p := range projects {
			names[p.ID] = p.DisplayName
			tasks[p.ID] = p.Task != nil
		}
		result.Workspaces = append(result.Workspaces, option{ID: store.ScratchScope, Owner: store.ScratchScope})
	}
	workspaces, err := h.db.Workspaces(filter)
	if err != nil {
		return result, err
	}
	for _, w := range workspaces {
		if (w.TaskID != "" && s.Project != store.ApplicationScope) || w.IsArchived || w.IsSleeping || w.PathUnavailable || w.Prunable || w.ArchivedCheckout != nil || w.SetupState == "creating" {
			continue
		}
		name := w.Branch
		if name == "" {
			name = w.DisplayName
		}
		item := option{ID: w.ID, Name: name, Owner: w.ProjectID, Shared: tasks[w.ProjectID]}
		if w.TaskID != "" {
			if !tasks[w.TaskID] {
				continue
			}
			item.Owner = w.TaskID
			item.Repository = names[w.ProjectID]
		}
		result.Workspaces = append(result.Workspaces, item)
	}
	return result, nil
}

func CanDecide(a model.Approval, decision string) bool {
	switch a.Kind {
	case "command", "file_change", "permissions", "tool_permission", "tool":
	default:
		return false
	}
	if len(a.Questions) > 0 || a.AutoDecision != "" || a.PersonOnly {
		return false
	}
	if decision != "allow" && decision != "deny" {
		return false
	}
	if len(a.Options) > 0 && !slices.Contains(a.Options, decision) {
		return false
	}
	for _, opt := range a.StructuredOptions {
		if opt.ID == decision && (strings.Contains(opt.Intent, "always") || opt.Intent == "unavailable") {
			return false
		}
	}
	return true
}

func (h handler) control(w http.ResponseWriter, r *http.Request, s *session) {
	if !s.can(ControlAgent) && !s.can(Approve) && !s.can(Review) {
		w.WriteHeader(403)
		return
	}
	var value any
	q := r.URL.Query()
	switch r.URL.Path {
	case "/v1/workspace":
		service, ok := s.agents.(WorkspaceService)
		if !ok || !s.can(Review) {
			w.WriteHeader(403)
			return
		}
		if r.URL.RawQuery != "" || r.Header.Get("Content-Type") != "application/json" {
			w.WriteHeader(400)
			return
		}
		var view View
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&view) != nil || decoder.Decode(new(any)) != io.EOF || view.Workspace == "" || view.Offset < 0 {
			w.WriteHeader(400)
			return
		}
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		stop := context.AfterFunc(s.ctx, cancel)
		defer stop()
		result, err := service.RemoteView(ctx, s.Project, view)
		if err != nil {
			w.WriteHeader(403)
			return
		}
		value = result
	case "/v1/options":
		if !s.can(ControlAgent) && !s.can(Review) {
			w.WriteHeader(403)
			return
		}
		v, err := h.options(s)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		value = v
	case "/v1/models":
		catalog, status := s.models(r)
		if status != http.StatusOK {
			w.WriteHeader(status)
			return
		}
		value = catalog
	case "/v1/approval":
		if !s.can(Approve) {
			w.WriteHeader(403)
			return
		}
		thread := q.Get("thread")
		if _, err := h.db.ProjectChatStatus(s.ctx, s.Project, thread); err != nil {
			w.WriteHeader(403)
			return
		}
		_, a, err := h.db.FindApprovalByID(q.Get("id"))
		if err != nil || a.ThreadID != thread {
			w.WriteHeader(403)
			return
		}
		decision := ""
		if a.Decision == "allow" || a.Decision == "deny" || a.Decision == "always" {
			decision = a.Decision
		}
		value = map[string]any{
			"id": a.ID, "turn": a.TurnID, "status": a.Status, "decision": decision,
			"summary": a.Summary, "command": a.Command, "paths": a.Paths, "tool": a.Tool, "description": a.Description,
			"allow": CanDecide(a, "allow"), "deny": CanDecide(a, "deny"),
		}
	case "/v1/commands":
		if r.Method == "GET" {
			value = s.commands.lookup(q.Get("id"))
			break
		}
		if r.URL.RawQuery != "" || r.Header.Get("Content-Type") != "application/json" {
			w.WriteHeader(400)
			return
		}
		limit := int64(96 << 10)
		if s.can(WriteFiles) || s.Attachments {
			limit = 5 << 20
		}
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
		if err != nil {
			w.WriteHeader(413)
			return
		}
		var cmd Command
		decoder := json.NewDecoder(bytes.NewReader(raw))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&cmd) != nil || decoder.Decode(new(any)) != io.EOF {
			w.WriteHeader(400)
			return
		}
		value = s.execute(cmd)
	}
	if s.ctx.Err() != nil {
		w.WriteHeader(401)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(value)
}
