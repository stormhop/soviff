package provider

import (
	"encoding/json"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	acp "github.com/coder/acp-go-sdk"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type acpTool struct {
	item      model.Item
	kind      acp.ToolKind
	name      string
	title     string
	input     json.RawMessage
	locations []acp.ToolCallLocation
	content   []acp.ToolCallContent
	output    json.RawMessage
	started   time.Time
}

func (t *acpTool) merge(u acp.ToolCallUpdate) {
	if v, ok := u.Kind.Value(); ok && v != "" && t.item.Kind == "" {
		t.kind = v
	}
	if v, ok := u.Name.Value(); ok && v != "" && t.item.Kind == "" {
		t.name = v
	}
	if v, ok := u.Title.Value(); ok && v != "" {
		t.title = v
	}
	if v, ok := u.RawInput.Value(); ok && len(v) > 0 {
		t.input = v
	}
	if v, ok := u.Locations.Value(); ok && v != nil {
		t.locations = v
	}
	if v, ok := u.Content.Value(); ok && v != nil {
		t.content = v
	}
	if v, ok := u.RawOutput.Value(); ok && len(v) > 0 {
		t.output = v
	}
}

func (t *acpTool) toolName() string {
	if t.name != "" {
		return t.name
	}
	if name, ok := strings.CutPrefix(t.title, "Run "); ok && !strings.ContainsAny(name, " \t\n") {
		return name
	}
	return ""
}

func (t *acpTool) inputString(keys ...string) string {
	var fields map[string]json.RawMessage
	if json.Unmarshal(t.input, &fields) != nil {
		return ""
	}
	for _, key := range keys {
		for name, raw := range fields {
			if !strings.EqualFold(name, key) {
				continue
			}
			var s string
			if json.Unmarshal(raw, &s) == nil && strings.TrimSpace(s) != "" {
				return s
			}
			var parts []string
			if json.Unmarshal(raw, &parts) == nil && len(parts) > 0 {
				return strings.Join(parts, " ")
			}
		}
	}
	return ""
}

func (t *acpTool) text() string {
	var parts []string
	for _, block := range t.content {
		if block.Content != nil && block.Content.Content.Text != nil {
			parts = append(parts, block.Content.Content.Text.Text)
		}
	}
	if len(parts) > 0 {
		return strings.Join(parts, "\n")
	}
	var s string
	if json.Unmarshal(t.output, &s) == nil {
		return s
	}
	var obj map[string]json.RawMessage
	if json.Unmarshal(t.output, &obj) == nil {
		for _, key := range []string{"output", "content", "text", "result"} {
			if json.Unmarshal(obj[key], &s) == nil && s != "" {
				return s
			}
		}
		if len(obj) == 0 {
			return ""
		}
	}
	if len(t.output) == 0 || string(t.output) == "null" {
		return ""
	}
	return string(t.output)
}

func (t *acpTool) path(workspace string) string {
	raw := ""
	if len(t.locations) > 0 {
		raw = t.locations[0].Path
	}
	if raw == "" {
		raw = t.inputString("path", "file_path", "filePath", "absolutePath", "file")
	}
	return acpDisplayPath(workspace, raw)
}

func acpDisplayPath(workspace, raw string) string {
	if raw == "" {
		return ""
	}
	if canon := CanonicalWorkspacePath(workspace, raw); canon != "" {
		return canon
	}
	if filepath.IsAbs(raw) && workspace != "" {
		if rel, err := filepath.Rel(workspace, raw); err == nil && !strings.HasPrefix(rel, "..") {
			return filepath.ToSlash(rel)
		}
	}
	return raw
}

var acpExitLine = regexp.MustCompile(`(?m)^Command exited with code (-?\d+)\.?\s*$`)

func acpCommandOutput(text string, output json.RawMessage) (string, *int) {
	var code *int
	var meta struct {
		ExitCode  *int `json:"exit_code"`
		ExitCode2 *int `json:"exitCode"`
	}
	if json.Unmarshal(output, &meta) == nil {
		code = meta.ExitCode
		if code == nil {
			code = meta.ExitCode2
		}
	}
	text = strings.ReplaceAll(text, "\r\n", "\n")
	if m := acpExitLine.FindStringSubmatch(text); m != nil {
		if code == nil {
			if n, err := strconv.Atoi(m[1]); err == nil {
				code = &n
			}
		}
		if _, rest, ok := strings.Cut(text, "Command output:\n"); ok {
			text = rest
		} else {
			text = acpExitLine.ReplaceAllString(text, "")
			if lines := strings.SplitN(text, "\n", 2); strings.HasPrefix(lines[0], "Duration: ") && len(lines) == 2 {
				text = lines[1]
			}
		}
	}
	return strings.TrimRight(text, "\n"), code
}

func normalizePlanStatus(status string) string {
	switch strings.ToLower(strings.ReplaceAll(status, "_", "")) {
	case "completed", "done", "complete":
		return "completed"
	case "inprogress", "active", "running":
		return "in_progress"
	default:
		return "pending"
	}
}

func (t *acpTool) planSteps() ([]model.PlanStep, bool) {
	if t.toolName() != "update_steps" {
		return nil, false
	}
	var in struct {
		Steps []struct {
			Title  string `json:"title"`
			Step   string `json:"step"`
			Status string `json:"status"`
		} `json:"steps"`
	}
	if json.Unmarshal(t.input, &in) != nil || len(in.Steps) == 0 {
		return nil, false
	}
	steps := make([]model.PlanStep, 0, len(in.Steps))
	for _, step := range in.Steps {
		text := step.Title
		if text == "" {
			text = step.Step
		}
		steps = append(steps, model.PlanStep{Text: text, Status: normalizePlanStatus(step.Status)})
	}
	return steps, true
}

func (t *acpTool) webSearch() bool {
	return t.kind == acp.ToolKindFetch || t.toolName() == "search_web" || strings.HasSuffix(t.title, " on Web")
}

func (s *acpSession) toolFileChanges(t *acpTool) []model.FileChangeEntry {
	var files []model.FileChangeEntry
	for _, block := range t.content {
		diff := block.Diff
		if diff == nil {
			continue
		}
		kind := "edit"
		oldText := ""
		switch {
		case t.kind == acp.ToolKindDelete:
			kind = "delete"
		case diff.OldText == nil:
			kind = "add"
		}
		if diff.OldText != nil {
			oldText = *diff.OldText
		}
		entry := model.FileChangeEntry{Path: acpDisplayPath(s.cfg.Workspace, diff.Path), Kind: kind}
		if kind == "delete" {
			entry.Diff, entry.Added, entry.Deleted = buildFileDiff(oldText, "")
		} else {
			entry.Diff, entry.Added, entry.Deleted = buildFileDiff(oldText, diff.NewText)
		}
		files = append(files, entry)
	}
	if len(files) > 0 {
		return files
	}
	kind := "edit"
	if t.kind == acp.ToolKindDelete {
		kind = "delete"
	}
	if t.kind == acp.ToolKindMove {
		kind = "rename"
	}
	for _, loc := range t.locations {
		if loc.Path != "" {
			files = append(files, model.FileChangeEntry{Path: acpDisplayPath(s.cfg.Workspace, loc.Path), Kind: kind})
		}
	}
	if len(files) == 0 {
		if p := t.path(s.cfg.Workspace); p != "" {
			files = append(files, model.FileChangeEntry{Path: p, Kind: kind})
		}
	}
	return files
}

func (s *acpSession) renderTool(t *acpTool, status model.ItemStatus) model.Item {
	item := t.item
	item.Status = status
	done := status != model.ItemInProgress
	var duration int64
	if done && !t.started.IsZero() {
		duration = time.Since(t.started).Milliseconds()
	}
	output := ""
	if done {
		output = TruncateText(t.text())
	}
	if steps, ok := t.planSteps(); ok {
		item.Kind = model.ItemPlan
		item.Payload = rawJSON(model.PlanPayload{Steps: steps})
		return item
	}
	switch {
	case t.kind == acp.ToolKindRead:
		item.Kind = model.ItemRead
		item.Payload = rawJSON(model.ReadPayload{Path: t.path(s.cfg.Workspace), Output: output, DurationMS: duration})
	case t.kind == acp.ToolKindEdit || t.kind == acp.ToolKindDelete || t.kind == acp.ToolKindMove:
		item.Kind = model.ItemFileChange
		item.Payload = rawJSON(model.FileChangePayload{Changes: s.toolFileChanges(t)})
	case t.kind == acp.ToolKindExecute:
		command := t.inputString("CommandLine", "command", "cmd")
		if command == "" {
			command = t.title
		}
		cwd := acpDisplayPath(s.cfg.Workspace, t.inputString("Cwd", "cwd", "workdir", "directory"))
		if cwd == "" || cwd == "." {
			cwd = s.cfg.Workspace
		}
		payload := model.CommandPayload{Command: command, Cwd: cwd, DurationMS: duration}
		if done {
			text, code := acpCommandOutput(t.text(), t.output)
			payload.Output, payload.ExitCode = TruncateText(text), code
		}
		item.Kind = model.ItemCommand
		item.Payload = rawJSON(payload)
	case t.webSearch():
		query := t.inputString("query", "q")
		url := t.inputString("url", "uri")
		if query == "" && url == "" {
			query = strings.TrimSuffix(strings.Trim(strings.TrimSuffix(t.title, " on Web"), `"`), `"`)
		}
		item.Kind = model.ItemWeb
		item.Payload = rawJSON(model.WebPayload{Query: query, URL: url, Output: output, Results: extractWebResults(output), DurationMS: duration})
	case t.kind == acp.ToolKindSearch:
		query := t.inputString("query", "pattern", "regex", "glob", "text")
		if query == "" {
			query = t.title
		}
		item.Kind = model.ItemSearch
		item.Payload = rawJSON(model.SearchPayload{Query: query, Path: acpDisplayPath(s.cfg.Workspace, t.inputString("path", "dir", "directory")), Output: output, DurationMS: duration})
	default:
		tool := t.toolName()
		if tool == "" {
			tool = t.title
		}
		input := ""
		if len(t.input) > 0 && string(t.input) != "null" && string(t.input) != "{}" {
			input = TruncateText(string(t.input))
		}
		item.Kind = model.ItemMCPTool
		item.Payload = rawJSON(model.MCPToolPayload{Server: s.cfg.ProviderName, Tool: tool, Input: input, Output: output, DurationMS: duration})
	}
	return item
}
