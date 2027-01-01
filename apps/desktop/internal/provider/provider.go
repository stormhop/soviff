package provider

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/dirlink"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type Capabilities = model.ProviderCapabilities
type Attachment = model.Attachment

type TurnInput struct {
	TurnID      string
	Prompt      string
	Attachments []Attachment
	Settings    model.TurnSettings
	Model       string
	Goal        *GoalStart
}

type Decision struct {
	Once     bool
	Action   string
	Feedback string
	Answers  []model.QuestionAnswer
}

type ProviderTurns interface {
	SaveProviderTurn(localTurn, remoteThread, remoteTurn string) error
	ProviderTurn(localTurn, remoteThread string) (string, error)
}

type SessionFolder struct{ Path, Project string }

type SessionConfig struct {
	Folders            []SessionFolder
	LaunchEnv          map[string]string
	Antigravity        bool
	Account            string
	Limits             func(json.RawMessage)
	TrustedProject     bool
	PermissionMode     string
	Args               []string
	Turns              ProviderTurns
	ThreadID           string
	Goal               *model.ThreadGoal
	Workspace          string
	ScratchDir         string
	RemoteID           string
	ProviderID         string
	ProviderName       string
	Kind               string
	AuthMethod         string
	Model              string
	ProjectRoot        string
	Permissions        model.PermissionSettings
	Guarded            bool
	MCPServers         []model.MCPServer
	HelperBinary       string
	EffortLevels       []string
	CompactTurn        func() error
	PermissionDecision func(tool, target string) string
	PromptSuggestions  func() bool
	Binary             string
	Scenario           string
	Instructions       string
	SessionEnvironment func() []string
	OnIdleExit         func()
	OnSessionReady     func()
	ConfirmModel       func(string) error
	Env                []string
	LoadMessages       func() ([]json.RawMessage, error)
	SaveMessages       func([]json.RawMessage) error
}

func (c SessionConfig) outsideFolders() []string {
	paths := []string{}
	for _, folder := range c.Folders {
		relative, err := filepath.Rel(c.Workspace, folder.Path)
		if err != nil || !filepath.IsLocal(relative) {
			paths = append(paths, folder.Path)
		}
	}
	return paths
}

func (c SessionConfig) suggestsPrompts() bool {
	return c.PromptSuggestions != nil && c.PromptSuggestions()
}

type Sink interface {
	RemoteID(id string)
	ItemStarted(item model.Item)
	ItemDelta(turnID, itemID, delta string)
	ItemCompleted(item model.Item)
	ApprovalRequested(a model.Approval)
	ApprovalResolved(id, decision string)
	UsageUpdated(turnID string, u model.Usage)
	Error(turnID, message, code, resetAt string)
}

type ItemUpdateSink interface {
	ItemUpdated(item model.Item)
}

type AgentUsageSink interface {
	AgentUsageUpdated(u model.AgentUsage)
}

func EmitItemUpdated(sink Sink, item model.Item) {
	if u, ok := sink.(ItemUpdateSink); ok {
		u.ItemUpdated(item)
	}
}

var ErrTurnBusy = errors.New("The chat is already running a turn")

type BackgroundTurnSink interface {
	BeginBackgroundTurn(reason string) (string, error)
	EndBackgroundTurn(turnID string, err error)
}

type PromptSuggestionSink interface {
	PromptSuggestion(text string)
}

func NormalizePromptSuggestion(raw string) string {
	text := strings.TrimSpace(raw)
	if text == "" || len(text) > 1000 || text == "NO_PREDICTION" {
		return ""
	}
	if text[0] == '{' || text[0] == '[' {
		var ignored any
		if json.Unmarshal([]byte(text), &ignored) == nil {
			return ""
		}
	}
	return text
}

func EmitPromptSuggestion(sink Sink, text string) {
	ps, ok := sink.(PromptSuggestionSink)
	if !ok {
		return
	}
	normalized := NormalizePromptSuggestion(text)
	if normalized == "" {
		return
	}
	ps.PromptSuggestion(normalized)
}

type Adapter interface {
	ID() string
	Capabilities(model string) Capabilities
	Open(ctx context.Context, cfg SessionConfig, sink Sink) (Session, error)
}

type Session interface {
	SendTurn(ctx context.Context, in TurnInput) error
	Interrupt() error
	RespondApproval(requestID string, d Decision) error
	Compact() error
	Close() error
}

type RollbackSession interface {
	Rollback(context.Context, string) error
}

var ErrUnsupported = errors.New("Operation is not supported by this provider")

func NewID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "id-fallback"
	}
	return hex.EncodeToString(b[:])
}

func TruncateText(text string) string {
	if len(text) > 16000 {
		end := 16000
		for end > 0 && !utf8.RuneStart(text[end]) {
			end--
		}
		return text[:end] + "\n[truncated]"
	}
	return text
}

func FormatTurnPrompt(prompt string, attachments []Attachment) string {
	if len(attachments) == 0 {
		return prompt
	}
	var b strings.Builder
	b.WriteString(prompt)
	for _, a := range attachments {
		if a.Kind == "image" {
			continue
		}
		if strings.TrimSpace(a.Content) == "" && strings.TrimSpace(a.Path) == "" {
			continue
		}
		b.WriteString("\n\n--- Attachment")
		if a.Kind != "" {
			b.WriteString(" (" + a.Kind + ")")
		}
		if a.Label != "" {
			b.WriteString(": " + a.Label)
		} else if a.Path != "" {
			b.WriteString(": " + a.Path)
		}
		b.WriteString(" ---\n")
		if a.Path != "" && a.Label != a.Path {
			b.WriteString("Path: " + a.Path + "\n")
		}
		if a.Content != "" {
			b.WriteString(a.Content)
			if !strings.HasSuffix(a.Content, "\n") {
				b.WriteByte('\n')
			}
		}
		b.WriteString("--- End attachment ---")
	}
	return b.String()
}

func AgentPath(root, path string) (string, error) {
	if path == "" || filepath.IsAbs(path) {
		return "", errors.New("Use a relative repository path")
	}
	clean := filepath.Clean(path)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", errors.New("Path must name a file inside the repository")
	}
	current := root
	for _, part := range strings.Split(clean, string(filepath.Separator)) {
		if strings.EqualFold(part, ".git") {
			return "", errors.New("Git metadata is protected")
		}
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return "", err
		}
		if dirlink.IsLink(current, info) {
			return "", errors.New("Symbolic links are not available to API agents")
		}
	}
	return current, nil
}

func CanonicalWorkspacePath(workspace, rawPath string) string {
	if rawPath == "" || workspace == "" {
		return ""
	}
	root := workspace
	if resolvedRoot, err := dirlink.Resolve(workspace); err == nil {
		root = resolvedRoot
	}
	root, err := filepath.Abs(root)
	if err != nil {
		return ""
	}
	full := rawPath
	if !filepath.IsAbs(full) {
		full = filepath.Join(root, full)
	}
	full, err = filepath.Abs(full)
	if err != nil {
		return ""
	}
	if resolved, resolveErr := dirlink.Resolve(full); resolveErr == nil {
		full = resolved
	} else {
		parent, parentErr := dirlink.Resolve(filepath.Dir(full))
		if parentErr != nil {
			return ""
		}
		full = filepath.Join(parent, filepath.Base(full))
	}
	relative, err := filepath.Rel(root, full)
	if err != nil || relative == "." || relative == ".." || filepath.IsAbs(relative) || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return ""
	}
	relative = filepath.ToSlash(filepath.Clean(relative))
	if _, err := AgentPath(root, relative); err != nil {
		return ""
	}
	return relative
}

func rawJSON(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}
