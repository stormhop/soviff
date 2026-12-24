package agentsessions

import (
	"bufio"
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/klauspost/compress/zstd"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/extension"
	tableast "github.com/yuin/goldmark/extension/ast"
	"github.com/yuin/goldmark/text"
	_ "modernc.org/sqlite"
)

type Session struct {
	ID            string    `json:"id"`
	Agent         string    `json:"agent"`
	Path          string    `json:"path"`
	Cwd           string    `json:"cwd"`
	Branch        string    `json:"branch,omitempty"`
	Model         string    `json:"model,omitempty"`
	Title         string    `json:"title"`
	Preview       string    `json:"preview"`
	LatestMessage string    `json:"latestMessage,omitempty"`
	Evidence      string    `json:"evidence,omitempty"`
	Messages      int       `json:"messages"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
	ChatID        string    `json:"chatId,omitempty"`
	WorkspaceID   string    `json:"workspaceId,omitempty"`
	Foreign       bool      `json:"foreign,omitempty"`
}

type Exchange struct {
	Prompt  string
	Answer  string
	Started time.Time
	Ended   time.Time
}

type Message struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

type parsed struct {
	session   Session
	exchanges []Exchange
	first     string
	recent    []Message
	paginated bool
	hidden    bool
}

type cacheEntry struct {
	mod  time.Time
	size int64
	p    parsed
}

type AgentScan struct {
	Agent string `json:"agent"`
	Files int    `json:"files"`
	Read  int    `json:"read"`
}

type ScanStatus struct {
	StartedAt time.Time   `json:"startedAt"`
	SettledAt time.Time   `json:"settledAt"`
	Agents    []AgentScan `json:"agents"`
}

type Scanner struct {
	Home           string
	CodexDir       string
	ClaudeDir      string
	AntigravityDir string
	AccountsDir    string
	last           ScanStatus
	mu             sync.Mutex
	cache          map[string]cacheEntry
}

func NewScanner(home string) *Scanner {
	return &Scanner{Home: home, cache: map[string]cacheEntry{}}
}

func (s *Scanner) codexDir() string {
	return expandDir(s.Home, s.CodexDir, ".codex")
}

func (s *Scanner) claudeDir() string {
	return expandDir(s.Home, s.ClaudeDir, ".claude")
}

func (s *Scanner) antigravityDirs() []string {
	if strings.TrimSpace(s.AntigravityDir) != "" {
		return []string{expandDir(s.Home, s.AntigravityDir, filepath.Join(".gemini", "antigravity-cli"))}
	}
	return []string{
		filepath.Join(s.Home, ".gemini", "antigravity-cli"),
		filepath.Join(s.Home, ".gemini", "antigravity"),
	}
}

func (s *Scanner) accountDirs(pattern ...string) []string {
	if s.AccountsDir == "" {
		return nil
	}
	dirs, _ := filepath.Glob(filepath.Join(append([]string{globEscape(s.AccountsDir)}, pattern...)...))
	return dirs
}

func (s *Scanner) foreignAntigravityDirs() []string {
	dirs := s.accountDirs("antigravity-homes", "*", ".gemini", "antigravity-cli")
	for _, base := range []string{
		filepath.Join(s.Home, "Library", "Application Support"),
		filepath.Join(s.Home, "AppData", "Roaming"),
		filepath.Join(s.Home, ".config"),
	} {
		orca, _ := filepath.Glob(filepath.Join(globEscape(base), "orca", "agy-sessions", "*"))
		dirs = append(dirs, orca...)
	}
	return dirs
}

func globEscape(path string) string {
	if filepath.Separator == '\\' {
		return path
	}
	return strings.NewReplacer(`\`, `\\`, "*", `\*`, "?", `\?`, "[", `\[`).Replace(path)
}

func expandDir(home, override, fallback string) string {
	dir := strings.TrimSpace(override)
	if dir == "" {
		return filepath.Join(home, fallback)
	}
	if dir == "~" {
		return home
	}
	if strings.HasPrefix(dir, "~/") {
		return filepath.Join(home, dir[2:])
	}
	return dir
}

func (s *Scanner) List() []Session { return s.Search("") }

func (s *Scanner) Status() ScanStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	status := s.last
	if status.Agents == nil {
		status.Agents = []AgentScan{}
	}
	return status
}

func (s *Scanner) Search(query string) []Session {
	return s.SearchContext(context.Background(), query)
}

func (s *Scanner) SearchContext(ctx context.Context, query string) []Session {
	if ctx == nil {
		ctx = context.Background()
	}
	if ctx.Err() != nil {
		return []Session{}
	}
	var search *regexp.Regexp
	if trimmed := strings.TrimSpace(query); trimmed != "" {
		var err error
		search, err = regexp.Compile("(?i)" + regexp.QuoteMeta(trimmed))
		if err != nil {
			return []Session{}
		}
	}

	started := time.Now().UTC()
	files := s.files()
	if ctx.Err() != nil {
		return []Session{}
	}
	titles := codexTitles(filepath.Join(s.codexDir(), "session_index.jsonl"))
	agySummaries := s.antigravitySummaries()
	results := make([]parsed, len(files))
	oks := make([]bool, len(files))
	jobs := make(chan int)
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				if ctx.Err() != nil {
					return
				}
				results[i], oks[i] = s.parseSafely(files[i])
			}
		}()
	}
	for i := range files {
		select {
		case <-ctx.Done():
			close(jobs)
			wg.Wait()
			return []Session{}
		case jobs <- i:
		}
	}
	close(jobs)
	wg.Wait()
	if ctx.Err() != nil {
		return []Session{}
	}
	status := ScanStatus{StartedAt: started, SettledAt: time.Now().UTC(), Agents: []AgentScan{{Agent: "claude"}, {Agent: "codex"}, {Agent: "antigravity"}}}
	for i, f := range files {
		for j := range status.Agents {
			if status.Agents[j].Agent == f.agent {
				status.Agents[j].Files++
				if oks[i] {
					status.Agents[j].Read++
				}
			}
		}
	}
	s.mu.Lock()
	s.last = status
	s.mu.Unlock()
	out := make([]Session, 0, len(files))
	for i, p := range results {
		if !oks[i] {
			continue
		}
		if p.session.Agent == "antigravity" {
			applyAntigravitySummary(&p, agySummaries[p.session.ID])
		}
		p.session.Foreign = files[i].foreign
		if p.hidden || p.session.ID == "" || p.session.Cwd == "" {
			continue
		}
		if t := titles[p.session.ID]; p.session.Agent == "codex" && t != "" {
			p.session.Title = t
		}
		if search != nil {
			for j := len(p.exchanges) - 1; j >= 0 && p.session.Evidence == ""; j-- {
				for _, text := range []string{p.exchanges[j].Answer, p.exchanges[j].Prompt} {
					if match := search.FindStringIndex(text); match != nil {
						start := match[0]
						for i := 0; start > 0 && i < 55; i++ {
							_, size := utf8.DecodeLastRuneInString(text[:start])
							start -= size
						}
						p.session.Evidence = clip(text[start:], 240)
						break
					}
				}
			}
			if p.session.Evidence == "" && !search.MatchString(strings.Join([]string{p.session.ID, p.session.Title, p.session.Cwd, p.session.Branch, p.session.Model, p.session.Agent}, "\n")) {
				continue
			}
		}
		out = append(out, p.session)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].UpdatedAt.After(out[j].UpdatedAt) })
	seen := make(map[string]struct{}, len(out))
	return slices.DeleteFunc(out, func(session Session) bool {
		key := session.Agent + ":" + session.ID
		_, duplicate := seen[key]
		seen[key] = struct{}{}
		return duplicate
	})
}

func (s *Scanner) lookup(path string) (parsed, bool) {
	s.mu.Lock()
	entry, known := s.cache[path]
	s.mu.Unlock()
	if known {
		if info, err := os.Stat(path); err == nil && entry.mod.Equal(info.ModTime()) && entry.size == info.Size() {
			return entry.p, true
		}
	}
	for _, f := range s.files() {
		if f.path == path {
			return s.parse(path, f.agent)
		}
	}
	return parsed{}, false
}

func (s *Scanner) Preview(path string) (string, []Message, bool) {
	p, ok := s.lookup(path)
	if !ok || p.hidden {
		return "", nil, false
	}
	return p.first, p.recent, true
}

func (s *Scanner) Load(path string) (Session, []Exchange, bool) {
	p, ok := s.lookup(path)
	if !ok {
		return Session{}, nil, false
	}
	if p.session.Agent == "antigravity" {
		summaries := s.antigravitySummaries()
		applyAntigravitySummary(&p, summaries[p.session.ID])
	}
	if p.hidden {
		return Session{}, nil, false
	}
	if p.session.Agent == "codex" {
		if t := codexTitles(filepath.Join(s.codexDir(), "session_index.jsonl"))[p.session.ID]; t != "" {
			p.session.Title = t
		}
	}
	return p.session, p.exchanges, true
}

func (s *Scanner) Delete(path string, remove func(string) error) error {
	if remove == nil {
		remove = os.RemoveAll
	}
	for _, f := range s.files() {
		if f.path != path {
			continue
		}
		if f.agent == "antigravity" {
			dir := filepath.Dir(filepath.Dir(filepath.Dir(f.path)))
			parentDir := filepath.Clean(filepath.Dir(dir))
			allowed := false
			for _, root := range append(s.antigravityDirs(), s.foreignAntigravityDirs()...) {
				if parentDir == filepath.Clean(filepath.Join(root, "brain")) {
					allowed = true
					break
				}
			}
			if !allowed {
				return errors.New("Session path is outside the Antigravity store")
			}
			if err := remove(dir); err != nil {
				return err
			}
		} else {
			if err := remove(f.path); err != nil {
				return err
			}
			if f.agent == "claude" {
				sibling := strings.TrimSuffix(f.path, ".jsonl")
				if info, err := os.Stat(sibling); err == nil && info.IsDir() {
					if err := remove(sibling); err != nil {
						return err
					}
				}
			}
		}
		s.mu.Lock()
		delete(s.cache, f.path)
		s.mu.Unlock()
		return nil
	}
	return errors.New("The original session is unavailable")
}

type file struct {
	path, agent string
	foreign     bool
}

func (s *Scanner) files() []file {
	var out []file
	for i, root := range append([]string{s.codexDir()}, s.accountDirs("codex-homes", "*")...) {
		_ = filepath.WalkDir(filepath.Join(root, "sessions"), func(path string, d os.DirEntry, err error) error {
			if err == nil && !d.IsDir() && (strings.HasSuffix(path, ".jsonl") || strings.HasSuffix(path, ".jsonl.zst")) {
				out = append(out, file{path, "codex", i > 0})
			}
			return nil
		})
	}
	for i, root := range append([]string{s.claudeDir()}, s.accountDirs("claude-profiles", "*")...) {
		claude, _ := filepath.Glob(filepath.Join(globEscape(root), "projects", "*", "*.jsonl"))
		for _, path := range claude {
			out = append(out, file{path, "claude", i > 0})
		}
	}
	seenAgy := map[string]struct{}{}
	own := s.antigravityDirs()
	for i, root := range append(own, s.foreignAntigravityDirs()...) {
		agy, _ := filepath.Glob(filepath.Join(globEscape(root), "brain", "*", ".system_generated", "logs", "transcript.jsonl"))
		for _, path := range agy {
			id := filepath.Base(filepath.Dir(filepath.Dir(filepath.Dir(path))))
			if _, dup := seenAgy[id]; dup {
				continue
			}
			seenAgy[id] = struct{}{}
			out = append(out, file{path, "antigravity", i >= len(own)})
		}
	}
	return out
}

func (s *Scanner) antigravitySummaries() map[string]agySummary {
	merged := map[string]agySummary{}
	dirs := append(s.antigravityDirs(), s.foreignAntigravityDirs()...)
	for i := len(dirs) - 1; i >= 0; i-- {
		for id, summary := range antigravitySummaries(filepath.Join(dirs[i], "conversation_summaries.db")) {
			merged[id] = summary
		}
	}
	return merged
}

func (s *Scanner) parseSafely(f file) (p parsed, ok bool) {
	defer func() {
		if reason := recover(); reason != nil {
			log.Printf("session %s could not be read: %v", f.path, reason)
			p, ok = parsed{}, false
		}
	}()
	return s.parse(f.path, f.agent)
}

func (s *Scanner) parse(path, agent string) (parsed, bool) {
	info, err := os.Stat(path)
	if err != nil {
		return parsed{}, false
	}
	s.mu.Lock()
	if c, ok := s.cache[path]; ok && c.mod.Equal(info.ModTime()) && c.size == info.Size() {
		s.mu.Unlock()
		return c.p, true
	}
	s.mu.Unlock()
	f, err := os.Open(path)
	if err != nil {
		return parsed{}, false
	}
	defer f.Close()
	var reader io.Reader = f
	if strings.HasSuffix(path, ".zst") {
		zr, err := zstd.NewReader(f, zstd.WithDecoderConcurrency(1))
		if err != nil {
			return parsed{}, false
		}
		defer zr.Close()
		reader = zr
	}
	var p parsed
	if agent == "codex" {
		p = parseCodex(reader)
	} else if agent == "antigravity" {
		id := filepath.Base(filepath.Dir(filepath.Dir(filepath.Dir(path))))
		p = parseAntigravity(reader, id)
	} else {
		p = parseClaude(reader, strings.TrimSuffix(filepath.Base(path), ".jsonl"))
	}
	p.session.Agent = agent
	p.session.Path = path
	if p.session.UpdatedAt.IsZero() {
		p.session.UpdatedAt = info.ModTime().UTC()
	}
	if p.session.CreatedAt.IsZero() {
		p.session.CreatedAt = p.session.UpdatedAt
	}
	finish(&p)
	s.mu.Lock()
	s.cache[path] = cacheEntry{info.ModTime(), info.Size(), p}
	s.mu.Unlock()
	return p, true
}

func finish(p *parsed) {
	if p.first == "" && len(p.exchanges) > 0 {
		p.first = p.exchanges[0].Prompt
	}
	p.session.Preview = clip(p.first, 240)
	if n := len(p.recent); n > 0 {
		last := p.recent[n-1]
		role := "User: "
		if last.Role == "assistant" {
			role = "Assistant: "
		}
		p.session.LatestMessage = role + clip(last.Text, 240)
	}
	if p.session.Title == "" {
		p.session.Title = clip(firstLine(p.first), 400)
	}
}

func remember(p *parsed, role, text string) {
	text = strings.TrimSpace(text)
	if text == "" || (role == "user" && injected(text)) {
		return
	}
	if role == "user" && p.first == "" {
		p.first = text
	}
	p.recent = append(p.recent, Message{Role: role, Text: text})
	if len(p.recent) > 3 {
		p.recent = p.recent[len(p.recent)-3:]
	}
}

func lines(r io.Reader, fn func([]byte)) {
	br := bufio.NewReaderSize(r, 1<<16)
	for {
		line, err := br.ReadBytes('\n')
		if len(line) > 0 {
			fn(line)
		}
		if err != nil {
			return
		}
	}
}

func stamp(v string) time.Time {
	t, err := time.Parse(time.RFC3339Nano, v)
	if err != nil {
		return time.Time{}
	}
	return t.UTC()
}

func clip(s string, n int) string {
	s = strings.TrimSpace(s)
	count := 0
	for end := range s {
		if count == n {
			return strings.TrimSpace(s[:end]) + "…"
		}
		count++
	}
	return s
}

func firstLine(s string) string {
	s, _, _ = strings.Cut(strings.TrimSpace(s), "\n")
	return s
}

func injected(text string) bool {
	t := strings.TrimSpace(text)
	return t == "" || strings.HasPrefix(t, "<") || strings.HasPrefix(t, "# AGENTS.md") || strings.HasPrefix(t, "Caveat:")
}

func appendAnswer(p *parsed, text string, at time.Time) {
	text = strings.TrimSpace(text)
	if text == "" || len(p.exchanges) == 0 {
		return
	}
	e := &p.exchanges[len(p.exchanges)-1]
	if e.Answer != "" {
		if continuesMarkdownTable(e.Answer, text) {
			e.Answer += "\n"
		} else {
			e.Answer += "\n\n"
		}
	}
	e.Answer += text
	if !at.IsZero() {
		e.Ended = at
	}
}

var tableParser = goldmark.New(goldmark.WithExtensions(extension.Table)).Parser()

func continuesMarkdownTable(previous, next string) bool {
	first, rest, _ := strings.Cut(next, "\n")
	last := previous[strings.LastIndexByte(previous, '\n')+1:]
	if !strings.Contains(first, "|") || !strings.Contains(last, "|") {
		return false
	}
	second, _, _ := strings.Cut(rest, "\n")
	if strings.Contains(second, "|") && strings.Trim(second, "|:- \t\r") == "" {
		return false
	}
	doc := tableParser.Parse(text.NewReader([]byte(previous + "\n" + first)))
	return doc.LastChild() != nil && doc.LastChild().Kind() == tableast.KindTable
}

func appendPrompt(p *parsed, text string, at time.Time) {
	p.exchanges = append(p.exchanges, Exchange{Prompt: strings.TrimSpace(text), Started: at, Ended: at})
}

func head(line []byte, n int) []byte {
	if len(line) > n {
		return line[:n]
	}
	return line
}

func parseCodex(r io.Reader) parsed {
	var p parsed
	lines(r, func(line []byte) {
		h := head(line, 160)
		event := bytes.Contains(h, []byte(`"event_msg"`)) && (bytes.Contains(h, []byte(`"type":"user_message"`)) || bytes.Contains(h, []byte(`"type":"agent_message"`)) || (bytes.Contains(h, []byte(`"item_completed"`)) && (bytes.Contains(line, []byte(`"type":"UserMessage"`)) || bytes.Contains(line, []byte(`"type":"AgentMessage"`)))))
		if !event && !bytes.Contains(h, []byte(`"session_meta"`)) && !bytes.Contains(h, []byte(`"turn_context"`)) && !(bytes.Contains(h, []byte(`"response_item"`)) && bytes.Contains(h, []byte(`"type":"message"`))) {
			return
		}
		var row struct {
			Timestamp string          `json:"timestamp"`
			Type      string          `json:"type"`
			Payload   json.RawMessage `json:"payload"`
		}
		if json.Unmarshal(line, &row) != nil {
			return
		}
		at := stamp(row.Timestamp)
		if !at.IsZero() {
			p.session.UpdatedAt = at
		}
		switch row.Type {
		case "session_meta":
			var meta struct {
				ID        string          `json:"id"`
				Cwd       string          `json:"cwd"`
				Timestamp string          `json:"timestamp"`
				Parent    string          `json:"parent_thread_id"`
				History   string          `json:"history_mode"`
				AgentPath string          `json:"agent_path"`
				Source    json.RawMessage `json:"source"`
				Git       struct {
					Branch string `json:"branch"`
				} `json:"git"`
			}
			if json.Unmarshal(row.Payload, &meta) != nil || p.session.ID != "" {
				return
			}
			p.session.ID = meta.ID
			p.session.Cwd = meta.Cwd
			p.session.Branch = meta.Git.Branch
			p.session.CreatedAt = stamp(meta.Timestamp)
			p.paginated = meta.History == "paginated"
			src := strings.ToLower(string(meta.Source))
			p.hidden = meta.Parent != "" || meta.AgentPath != "" || strings.Contains(src, "subagent")
		case "turn_context":
			var tc struct {
				Model string `json:"model"`
			}
			if json.Unmarshal(row.Payload, &tc) == nil && tc.Model != "" {
				p.session.Model = tc.Model
			}
		case "response_item":
			var msg struct {
				Type    string `json:"type"`
				Role    string `json:"role"`
				Content []struct {
					Type string `json:"type"`
					Text string `json:"text"`
				} `json:"content"`
			}
			if json.Unmarshal(row.Payload, &msg) != nil || msg.Type != "message" {
				return
			}
			var b strings.Builder
			for _, c := range msg.Content {
				if c.Type == "input_text" || c.Type == "output_text" || c.Type == "text" {
					if b.Len() > 0 {
						b.WriteString("\n")
					}
					b.WriteString(c.Text)
				}
			}
			text := b.String()
			if !p.paginated {
				p.session.Messages++
				if msg.Role == "user" || msg.Role == "assistant" {
					remember(&p, msg.Role, text)
				}
			}
			switch msg.Role {
			case "user":
				if !injected(text) {
					appendPrompt(&p, text, at)
				}
			case "assistant":
				appendAnswer(&p, text, at)
			}
		case "event_msg":
			var ev struct {
				Type    string `json:"type"`
				Message string `json:"message"`
				Item    struct {
					Type    string `json:"type"`
					Content []struct {
						Text string `json:"text"`
					} `json:"content"`
				} `json:"item"`
			}
			if json.Unmarshal(row.Payload, &ev) != nil {
				return
			}
			switch {
			case ev.Type == "item_completed" && p.paginated && (ev.Item.Type == "UserMessage" || ev.Item.Type == "AgentMessage"):
				var b strings.Builder
				for _, c := range ev.Item.Content {
					if b.Len() > 0 {
						b.WriteString("\n")
					}
					b.WriteString(c.Text)
				}
				p.session.Messages++
				role := "assistant"
				if ev.Item.Type == "UserMessage" {
					role = "user"
				}
				remember(&p, role, b.String())
			case ev.Type == "user_message" || ev.Type == "agent_message":
				p.session.Messages++
				if p.paginated {
					role := "assistant"
					if ev.Type == "user_message" {
						role = "user"
					}
					remember(&p, role, ev.Message)
				}
			}
		}
	})
	return p
}

func parseClaude(r io.Reader, id string) parsed {
	var p parsed
	p.session.ID = id
	lines(r, func(line []byte) {
		if bytes.Contains(line, []byte(`"type":"user"`)) || bytes.Contains(line, []byte(`"type":"assistant"`)) {
			var kind struct {
				Type string `json:"type"`
			}
			if json.Unmarshal(line, &kind) == nil && (kind.Type == "user" || kind.Type == "assistant") {
				p.session.Messages++
			}
		}
		if !bytes.Contains(line, []byte(`"type":"text"`)) && !bytes.Contains(line, []byte(`"content":"`)) && !bytes.Contains(line, []byte(`"type":"custom-title"`)) && !bytes.Contains(line, []byte(`"type":"summary"`)) {
			return
		}
		var row struct {
			Type        string          `json:"type"`
			Timestamp   string          `json:"timestamp"`
			Cwd         string          `json:"cwd"`
			GitBranch   string          `json:"gitBranch"`
			IsSidechain bool            `json:"isSidechain"`
			IsMeta      bool            `json:"isMeta"`
			CustomTitle string          `json:"customTitle"`
			Summary     string          `json:"summary"`
			Message     json.RawMessage `json:"message"`
		}
		if json.Unmarshal(line, &row) != nil {
			return
		}
		switch row.Type {
		case "custom-title":
			if row.CustomTitle != "" {
				p.session.Title = clip(row.CustomTitle, 80)
			}
			return
		case "summary":
			if row.Summary != "" && p.session.Title == "" {
				p.session.Title = clip(row.Summary, 80)
			}
			return
		case "user", "assistant":
		default:
			return
		}
		if row.IsSidechain || row.IsMeta {
			return
		}
		at := stamp(row.Timestamp)
		if !at.IsZero() {
			if p.session.CreatedAt.IsZero() {
				p.session.CreatedAt = at
			}
			p.session.UpdatedAt = at
		}
		if row.Cwd != "" && p.session.Cwd == "" {
			p.session.Cwd = row.Cwd
		}
		if row.GitBranch != "" && row.GitBranch != "HEAD" {
			p.session.Branch = row.GitBranch
		}
		var msg struct {
			Model   string          `json:"model"`
			Content json.RawMessage `json:"content"`
		}
		if json.Unmarshal(row.Message, &msg) != nil {
			return
		}
		if msg.Model != "" && !strings.HasPrefix(msg.Model, "<") {
			p.session.Model = msg.Model
		}
		text := ""
		var str string
		if json.Unmarshal(msg.Content, &str) == nil {
			text = str
		} else {
			var parts []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			}
			if json.Unmarshal(msg.Content, &parts) != nil {
				return
			}
			var b strings.Builder
			for _, c := range parts {
				if c.Type == "text" {
					if b.Len() > 0 {
						b.WriteString("\n")
					}
					b.WriteString(c.Text)
				}
			}
			text = b.String()
		}
		remember(&p, row.Type, text)
		if row.Type == "user" {
			if !injected(text) {
				appendPrompt(&p, text, at)
			}
			return
		}
		appendAnswer(&p, text, at)
	})
	return p
}

func codexTitles(path string) map[string]string {
	out := map[string]string{}
	f, err := os.Open(path)
	if err != nil {
		return out
	}
	defer f.Close()
	lines(f, func(line []byte) {
		var row struct {
			ID   string `json:"id"`
			Name string `json:"thread_name"`
		}
		if json.Unmarshal(line, &row) == nil && row.ID != "" && strings.TrimSpace(row.Name) != "" {
			out[row.ID] = clip(row.Name, 80)
		}
	})
	return out
}

type agySummary struct {
	title     string
	preview   string
	cwd       string
	updatedAt time.Time
	hidden    bool
	found     bool
}

func antigravitySummaries(dbPath string) map[string]agySummary {
	out := map[string]agySummary{}
	if _, err := os.Stat(dbPath); err != nil {
		return out
	}
	dsn := "file:" + filepath.ToSlash(dbPath) + "?mode=ro&_pragma=busy_timeout(1000)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return out
	}
	defer db.Close()
	rows, err := db.Query(`SELECT conversation_id, title, preview, last_modified_time, workspace_uris, parent_conversation_id FROM conversation_summaries`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id, title, preview, modified, urisRaw, parent string
		if err := rows.Scan(&id, &title, &preview, &modified, &urisRaw, &parent); err != nil {
			continue
		}
		if id == "" {
			continue
		}
		var uris []string
		_ = json.Unmarshal([]byte(urisRaw), &uris)
		cwd := ""
		for _, raw := range uris {
			if parsedURI, err := url.Parse(raw); err == nil && parsedURI.Scheme == "file" && parsedURI.Path != "" {
				cwd = parsedURI.Path
				break
			}
		}
		updatedAt := parseSQLiteTime(modified)
		out[id] = agySummary{
			title:     strings.TrimSpace(title),
			preview:   strings.TrimSpace(preview),
			cwd:       cwd,
			updatedAt: updatedAt,
			hidden:    strings.TrimSpace(parent) != "",
			found:     true,
		}
	}
	return out
}

func parseSQLiteTime(v string) time.Time {
	v = strings.TrimSpace(v)
	if v == "" {
		return time.Time{}
	}
	for _, layout := range []string{
		time.RFC3339Nano,
		"2006-01-02 15:04:05.999999999-07:00",
		"2006-01-02 15:04:05.999999999+00:00",
		"2006-01-02 15:04:05-07:00",
		"2006-01-02 15:04:05",
	} {
		if t, err := time.Parse(layout, v); err == nil {
			return t.UTC()
		}
	}
	return time.Time{}
}

func applyAntigravitySummary(p *parsed, s agySummary) {
	if !s.found {
		return
	}
	if s.hidden {
		p.hidden = true
	}
	if s.cwd != "" {
		p.session.Cwd = s.cwd
	}
	if s.title != "" {
		p.session.Title = clip(s.title, 80)
	}
	if p.session.Preview == "" && s.preview != "" {
		p.session.Preview = clip(s.preview, 240)
	}
	if !s.updatedAt.IsZero() && s.updatedAt.After(p.session.UpdatedAt) {
		p.session.UpdatedAt = s.updatedAt
	}
}

func cleanAntigravityUserText(text string) string {
	trimmed := strings.TrimSpace(text)
	if idx := strings.Index(trimmed, "<USER_REQUEST>"); idx >= 0 {
		rest := trimmed[idx+len("<USER_REQUEST>"):]
		if end := strings.Index(rest, "</USER_REQUEST>"); end >= 0 {
			return strings.TrimSpace(rest[:end])
		}
		return strings.TrimSpace(rest)
	}
	return trimmed
}

func parseAntigravity(r io.Reader, id string) parsed {
	var p parsed
	p.session.ID = id
	lines(r, func(line []byte) {
		if !bytes.Contains(line, []byte(`"USER_INPUT"`)) && !bytes.Contains(line, []byte(`"PLANNER_RESPONSE"`)) {
			return
		}
		var row struct {
			Type      string `json:"type"`
			CreatedAt string `json:"created_at"`
			Model     string `json:"model"`
			Content   string `json:"content"`
		}
		if json.Unmarshal(line, &row) != nil {
			return
		}
		at := stamp(row.CreatedAt)
		if !at.IsZero() {
			if p.session.CreatedAt.IsZero() {
				p.session.CreatedAt = at
			}
			p.session.UpdatedAt = at
		}
		switch row.Type {
		case "USER_INPUT":
			text := cleanAntigravityUserText(row.Content)
			if text == "" {
				return
			}
			p.session.Messages++
			remember(&p, "user", text)
			appendPrompt(&p, text, at)
		case "PLANNER_RESPONSE":
			if row.Model != "" {
				p.session.Model = row.Model
			}
			text := strings.TrimSpace(row.Content)
			if text == "" {
				return
			}
			p.session.Messages++
			remember(&p, "assistant", text)
			appendAnswer(&p, text, at)
		}
	})
	return p
}

func Within(path, root string) bool {
	if path == "" || root == "" {
		return false
	}
	path, root = CanonicalPath(path), CanonicalPath(root)
	return path == root || strings.HasPrefix(path, root+string(filepath.Separator))
}

func CanonicalPath(path string) string {
	if path == "" {
		return ""
	}
	return real(path)
}

func real(p string) string {
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return filepath.Clean(r)
	}
	return filepath.Clean(p)
}
