package agentsessions

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/klauspost/compress/zstd"
	_ "modernc.org/sqlite"
)

func write(t *testing.T, path string, rows ...string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(strings.Join(rows, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestScannerReadsCodexAndClaudeTranscripts(t *testing.T) {
	home := t.TempDir()
	write(t, filepath.Join(home, ".codex", "sessions", "2026", "12", "04", "rollout-a.jsonl"),
		`{"timestamp":"2026-12-04T10:00:00Z","type":"session_meta","payload":{"id":"cx-1","cwd":"/work/app","timestamp":"2026-12-04T10:00:00Z","git":{"branch":"feature"}}}`,
		`{"timestamp":"2026-12-04T10:00:01Z","type":"turn_context","payload":{"model":"gpt-5.5"}}`,
		`{"timestamp":"2026-12-04T10:00:01Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>x</environment_context>"}]}}`,
		`{"timestamp":"2026-12-04T10:00:02Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Fix the login bug"}]}}`,
		`{"timestamp":"2026-12-04T10:00:05Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Fixed it."}]}}`,
		`not json`,
	)
	write(t, filepath.Join(home, ".codex", "sessions", "2026", "12", "04", "rollout-sub.jsonl"),
		`{"timestamp":"2026-12-04T11:00:00Z","type":"session_meta","payload":{"id":"cx-sub","cwd":"/work/app","parent_thread_id":"cx-1"}}`,
		`{"timestamp":"2026-12-04T11:00:02Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"worker"}]}}`,
	)
	write(t, filepath.Join(home, ".codex", "session_index.jsonl"), `{"id":"cx-1","thread_name":"Login fix","updated_at":"2026-12-04T10:00:05Z"}`)
	write(t, filepath.Join(home, ".claude", "projects", "-work-app", "cl-1.jsonl"),
		`{"type":"user","timestamp":"2026-12-04T09:00:00Z","cwd":"/work/app","gitBranch":"main","message":{"role":"user","content":"Explain SSE reconnect"}}`,
		`{"type":"assistant","timestamp":"2026-12-04T09:00:03Z","message":{"model":"claude-opus-5-5","content":[{"type":"thinking","thinking":"..."},{"type":"text","text":"It retries with since."}]}}`,
		`{"type":"user","timestamp":"2026-12-04T09:00:04Z","isSidechain":true,"message":{"role":"user","content":"side"}}`,
		`{"type":"user","timestamp":"2026-12-04T09:00:05Z","message":{"role":"user","content":[{"type":"tool_result","content":"ok"}]}}`,
		`{"type":"custom-title","customTitle":"SSE notes","sessionId":"cl-1"}`,
	)
	s := NewScanner(home)
	list := s.List()
	if st := s.Status(); len(st.Agents) != 3 || st.Agents[0] != (AgentScan{"claude", 1, 1}) || st.Agents[1] != (AgentScan{"codex", 2, 2}) || st.Agents[2] != (AgentScan{"antigravity", 0, 0}) || st.SettledAt.IsZero() {
		t.Fatalf("scan status %+v", st)
	}
	if len(list) != 2 {
		t.Fatalf("got %d sessions: %+v", len(list), list)
	}
	matched := s.Search("RETRIES")
	if len(matched) != 1 || matched[0].ID != "cl-1" || matched[0].Evidence != "It retries with since." {
		t.Fatalf("assistant search %+v", matched)
	}
	cx, cl := list[0], list[1]
	if cx.ID != "cx-1" || cx.Agent != "codex" || cx.Title != "Login fix" || cx.Branch != "feature" || cx.Model != "gpt-5.5" || cx.Messages != 3 || cx.Preview != "Fix the login bug" {
		t.Fatalf("codex session %+v", cx)
	}
	if cl.ID != "cl-1" || cl.Agent != "claude" || cl.Title != "SSE notes" || cl.Cwd != "/work/app" || cl.Model != "claude-opus-5-5" || cl.Messages != 4 {
		t.Fatalf("claude session %+v", cl)
	}
	_, ex, ok := s.Load(cl.Path)
	if !ok || len(ex) != 1 || ex[0].Prompt != "Explain SSE reconnect" || ex[0].Answer != "It retries with since." {
		t.Fatalf("claude exchanges %+v", ex)
	}
	if _, _, ok := s.Load(filepath.Join(home, "elsewhere.jsonl")); ok {
		t.Fatal("loaded a path outside the session stores")
	}
}

func TestImportedTablesSurviveAssistantMessageBoundaries(t *testing.T) {
	tests := []struct {
		name  string
		parse func() parsed
	}{
		{
			name: "codex",
			parse: func() parsed {
				return parseCodex(strings.NewReader(strings.Join([]string{
					`{"timestamp":"2026-12-15T10:00:00Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Show the values"}]}}`,
					`{"timestamp":"2026-12-15T10:00:01Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"| Name | Value |\n| --- | --- |"}]}}`,
					`{"timestamp":"2026-12-15T10:00:02Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"| alpha | 1 |"}]}}`,
				}, "\n")))
			},
		},
		{
			name: "claude",
			parse: func() parsed {
				return parseClaude(strings.NewReader(strings.Join([]string{
					`{"type":"user","message":{"role":"user","content":"Show the values"}}`,
					`{"type":"assistant","message":{"content":[{"type":"text","text":"| Name | Value |\n| --- | --- |"}]}}`,
					`{"type":"assistant","message":{"content":[{"type":"text","text":"| alpha | 1 |"}]}}`,
				}, "\n")), "claude-1")
			},
		},
		{
			name: "antigravity",
			parse: func() parsed {
				return parseAntigravity(strings.NewReader(strings.Join([]string{
					`{"type":"USER_INPUT","content":"Show the values"}`,
					`{"type":"PLANNER_RESPONSE","content":"| Name | Value |\n| --- | --- |"}`,
					`{"type":"PLANNER_RESPONSE","content":"| alpha | 1 |"}`,
				}, "\n")), "agy-1")
			},
		},
	}
	want := "| Name | Value |\n| --- | --- |\n| alpha | 1 |"
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := test.parse()
			if len(got.exchanges) != 1 || got.exchanges[0].Answer != want {
				t.Fatalf("got exchanges %+v, want table %q", got.exchanges, want)
			}
		})
	}
}

func TestAppendAnswerKeepsParagraphAndCodeBoundaries(t *testing.T) {
	for _, fragments := range [][2]string{
		{"First paragraph.", "Second paragraph."},
		{"```go\nfmt.Println(1)", "```\nDone."},
	} {
		parsed := parsed{exchanges: []Exchange{{Prompt: "Question"}}}
		appendAnswer(&parsed, fragments[0], time.Time{})
		appendAnswer(&parsed, fragments[1], time.Time{})
		if !strings.Contains(parsed.exchanges[0].Answer, "\n\n") {
			t.Fatalf("fragments lost their separation: %q", parsed.exchanges[0].Answer)
		}
	}
}

func TestWithin(t *testing.T) {
	if !Within("/a/b/c", "/a/b") || !Within("/a/b", "/a/b") || Within("/a/bc", "/a/b") || Within("", "/a") {
		t.Fatal("Within")
	}
}

func TestScannerIncludesValidEmptySessions(t *testing.T) {
	home := t.TempDir()
	valid := filepath.Join(home, ".codex", "sessions", "empty.jsonl")
	write(t, valid, `{"timestamp":"2026-12-04T10:00:00Z","type":"session_meta","payload":{"id":"cx-empty","cwd":"/work/empty","timestamp":"2026-12-04T10:00:00Z"}}`)
	write(t, filepath.Join(home, ".codex", "sessions", "invalid.jsonl"), `{"timestamp":"2026-12-04T10:00:00Z","type":"session_meta","payload":{"id":"cx-invalid","timestamp":"2026-12-04T10:00:00Z"}}`)
	scanner := NewScanner(home)
	list := scanner.List()
	if len(list) != 1 || list[0].ID != "cx-empty" || list[0].Cwd != "/work/empty" || list[0].Messages != 0 {
		t.Fatalf("empty sessions %+v", list)
	}
	session, exchanges, ok := scanner.Load(list[0].Path)
	if !ok || session.ID != list[0].ID || len(exchanges) != 0 {
		t.Fatalf("empty load %+v %+v %v", session, exchanges, ok)
	}
}

func TestScannerCountsPaginatedCodexMessages(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".codex", "sessions", "2026", "12", "04", "rollout-p.jsonl")
	long := strings.Repeat("Long first prompt. ", 40)
	write(t, path,
		`{"timestamp":"2026-12-04T10:00:00Z","type":"session_meta","payload":{"id":"cx-p","cwd":"/work/app","history_mode":"paginated"}}`,
		`{"timestamp":"2026-12-04T10:00:01Z","type":"response_item","payload":{"type":"message","role":"developer","content":[{"type":"input_text","text":"rules"}]}}`,
		`{"timestamp":"2026-12-04T10:00:01Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"`+long+`"}]}}`,
		`{"timestamp":"2026-12-04T10:00:02Z","type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":"`+long+`"}]}}}`,
		`{"timestamp":"2026-12-04T10:00:03Z","type":"event_msg","payload":{"type":"item_completed","item":{"type":"Reasoning","content":[]}}}`,
		`{"timestamp":"2026-12-04T10:00:04Z","type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","content":[{"type":"Text","text":"Reading files"}],"phase":"commentary"}}}`,
		`{"timestamp":"2026-12-04T10:00:05Z","type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","content":[{"type":"Text","text":"Done"}],"phase":"final_answer"}}}`,
		`{"timestamp":"2026-12-04T10:00:06Z","type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":"Thanks"}]}}}`,
	)
	s := NewScanner(home)
	list := s.List()
	if len(list) != 1 || list[0].Messages != 4 || list[0].LatestMessage != "User: Thanks" {
		t.Fatalf("paginated session %+v", list)
	}
	first, recent, ok := s.Preview(path)
	if !ok || first != strings.TrimSpace(long) {
		t.Fatalf("first prompt %q", first)
	}
	if len(recent) != 3 || recent[0].Text != "Reading files" || recent[1] != (Message{"assistant", "Done"}) || recent[2] != (Message{"user", "Thanks"}) {
		t.Fatalf("recent %+v", recent)
	}
}

func TestScannerDeleteRemovesKnownSessionsAndRejectsOutsidePaths(t *testing.T) {
	home := t.TempDir()
	codexPath := filepath.Join(home, ".codex", "sessions", "2026", "12", "06", "rollout-del.jsonl")
	write(t, codexPath,
		`{"timestamp":"2026-12-06T10:00:00Z","type":"session_meta","payload":{"id":"cx-del","cwd":"/work/app","timestamp":"2026-12-06T10:00:00Z"}}`,
		`{"timestamp":"2026-12-06T10:00:01Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Hello"}]}}`,
	)
	claudePath := filepath.Join(home, ".claude", "projects", "-work-app", "cl-del.jsonl")
	write(t, claudePath,
		`{"type":"user","timestamp":"2026-12-06T10:00:00Z","cwd":"/work/app","message":{"role":"user","content":"Hi"}}`,
	)
	claudeSibling := filepath.Join(home, ".claude", "projects", "-work-app", "cl-del", "sub.jsonl")
	write(t, claudeSibling, `{}`)
	agyPath := filepath.Join(home, ".gemini", "antigravity-cli", "brain", "conv-del", ".system_generated", "logs", "transcript.jsonl")
	write(t, agyPath,
		`{"role":"user","text":"Start","cwd":"/work/app","timestamp":"2026-12-06T10:00:00Z"}`,
	)
	outsidePath := filepath.Join(home, "outside.jsonl")
	write(t, outsidePath, `{}`)

	s := NewScanner(home)
	if len(s.List()) < 2 {
		t.Fatalf("expected discovered sessions before delete")
	}
	if err := s.Delete(outsidePath, nil); err == nil {
		t.Fatal("expected error when deleting path outside session stores")
	}
	if _, err := os.Stat(outsidePath); err != nil {
		t.Fatal("outside file should not be removed")
	}
	if err := s.Delete(codexPath, nil); err != nil {
		t.Fatalf("delete codex: %v", err)
	}
	if _, err := os.Stat(codexPath); !os.IsNotExist(err) {
		t.Fatal("codex file still exists")
	}
	if err := s.Delete(claudePath, nil); err != nil {
		t.Fatalf("delete claude: %v", err)
	}
	if _, err := os.Stat(claudePath); !os.IsNotExist(err) {
		t.Fatal("claude file still exists")
	}
	if _, err := os.Stat(filepath.Dir(claudeSibling)); !os.IsNotExist(err) {
		t.Fatal("claude sibling dir still exists")
	}
	if err := s.Delete(agyPath, nil); err != nil {
		t.Fatalf("delete antigravity: %v", err)
	}
	if _, err := os.Stat(filepath.Join(home, ".gemini", "antigravity-cli", "brain", "conv-del")); !os.IsNotExist(err) {
		t.Fatal("antigravity conversation dir still exists")
	}
}

func TestScannerReadsAntigravityTranscripts(t *testing.T) {
	home := t.TempDir()
	agyRoot := filepath.Join(home, ".gemini", "antigravity-cli")
	if err := os.MkdirAll(agyRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(agyRoot, "conversation_summaries.db")
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`CREATE TABLE conversation_summaries (
		conversation_id text PRIMARY KEY,
		title text NOT NULL DEFAULT "",
		preview text NOT NULL DEFAULT "",
		last_modified_time datetime NOT NULL,
		workspace_uris text NOT NULL,
		parent_conversation_id text NOT NULL DEFAULT ""
	)`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(
		`INSERT INTO conversation_summaries VALUES
			('agy-1', 'Fix sidebar parity', 'Fix sidebar parity', '2026-12-05 13:12:00+00:00', '["file:///work/app%20one","file:///work"]', ''),
			('agy-sub', 'Worker', 'Worker', '2026-12-05 13:13:00+00:00', '["file:///work/app%20one"]', 'agy-1')`,
	); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(agyRoot, "brain", "agy-1", ".system_generated", "logs", "transcript.jsonl"),
		`{"step_index":0,"type":"USER_INPUT","created_at":"2026-12-05T13:10:00Z","content":"<USER_REQUEST>\nFix the editor theme\n</USER_REQUEST>"}`,
		`{"step_index":1,"type":"PLANNER_RESPONSE","created_at":"2026-12-05T13:11:00Z","model":"gemini-4-neon-medium","thinking":"checking"}`,
		`{"step_index":2,"type":"PLANNER_RESPONSE","created_at":"2026-12-05T13:11:30Z","model":"gemini-4-neon-medium","content":"Updated the editor theme."}`,
	)
	write(t, filepath.Join(agyRoot, "brain", "agy-sub", ".system_generated", "logs", "transcript.jsonl"),
		`{"step_index":0,"type":"USER_INPUT","created_at":"2026-12-05T13:12:00Z","content":"subagent prompt"}`,
	)

	s := NewScanner(home)
	list := s.List()
	if len(list) != 1 {
		t.Fatalf("got %d sessions: %+v", len(list), list)
	}
	got := list[0]
	if got.ID != "agy-1" || got.Agent != "antigravity" || got.Title != "Fix sidebar parity" || got.Cwd != "/work/app one" || got.Model != "gemini-4-neon-medium" || got.Messages != 2 || got.Preview != "Fix the editor theme" {
		t.Fatalf("antigravity session %+v", got)
	}
	loaded, exchanges, ok := s.Load(got.Path)
	if !ok || loaded.Cwd != "/work/app one" || len(exchanges) != 1 || exchanges[0].Prompt != "Fix the editor theme" || exchanges[0].Answer != "Updated the editor theme." {
		t.Fatalf("antigravity load %+v %+v %v", loaded, exchanges, ok)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if canceled := s.SearchContext(ctx, ""); len(canceled) != 0 {
		t.Fatalf("expected empty result for canceled context, got %+v", canceled)
	}
}

func writeZst(t *testing.T, path string, rows ...string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	zw, err := zstd.NewWriter(f)
	if err != nil {
		f.Close()
		t.Fatal(err)
	}
	if _, err := zw.Write([]byte(strings.Join(rows, "\n") + "\n")); err != nil {
		zw.Close()
		f.Close()
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		f.Close()
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestScannerReadsCompressedCodexTranscripts(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".codex", "sessions", "2026", "03", "27", "rollout-z.jsonl.zst")
	writeZst(t, path,
		`{"timestamp":"2026-03-27T10:00:00Z","type":"session_meta","payload":{"id":"cx-zst","cwd":"/work/archive","timestamp":"2026-03-27T10:00:00Z","git":{"branch":"main"}}}`,
		`{"timestamp":"2026-03-27T10:00:01Z","type":"turn_context","payload":{"model":"gpt-5.4"}}`,
		`{"timestamp":"2026-03-27T10:00:02Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Audit compressed history"}]}}`,
		`{"timestamp":"2026-03-27T10:00:05Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Decoded zstd archive cleanly."}]}}`,
	)
	s := NewScanner(home)
	list := s.List()
	if st := s.Status(); st.Agents[1] != (AgentScan{"codex", 1, 1}) {
		t.Fatalf("scan status %+v", st)
	}
	if len(list) != 1 || list[0].ID != "cx-zst" || list[0].Cwd != "/work/archive" || list[0].Model != "gpt-5.4" || list[0].Preview != "Audit compressed history" {
		t.Fatalf("compressed codex session %+v", list)
	}
	if matched := s.Search("zstd archive"); len(matched) != 1 || matched[0].ID != "cx-zst" {
		t.Fatalf("compressed search %+v", matched)
	}
	loaded, exchanges, ok := s.Load(path)
	if !ok || loaded.ID != "cx-zst" || len(exchanges) != 1 || exchanges[0].Answer != "Decoded zstd archive cleanly." {
		t.Fatalf("compressed load %+v %+v %v", loaded, exchanges, ok)
	}
	if err := s.Delete(path, nil); err != nil {
		t.Fatalf("delete compressed codex: %v", err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("compressed codex file still exists")
	}
}

func TestScannerReadsBothAntigravityStores(t *testing.T) {
	home := t.TempDir()
	setupDB := func(root, id, title, uri string) {
		if err := os.MkdirAll(root, 0o755); err != nil {
			t.Fatal(err)
		}
		db, err := sql.Open("sqlite", filepath.Join(root, "conversation_summaries.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		if _, err := db.Exec(`CREATE TABLE conversation_summaries (
			conversation_id text PRIMARY KEY,
			title text NOT NULL DEFAULT "",
			preview text NOT NULL DEFAULT "",
			last_modified_time datetime NOT NULL,
			workspace_uris text NOT NULL,
			parent_conversation_id text NOT NULL DEFAULT ""
		)`); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO conversation_summaries VALUES (?, ?, ?, '2026-12-05 13:12:00+00:00', ?, '')`, id, title, title, `["`+uri+`"]`); err != nil {
			t.Fatal(err)
		}
	}
	cliRoot := filepath.Join(home, ".gemini", "antigravity-cli")
	ideRoot := filepath.Join(home, ".gemini", "antigravity")
	setupDB(cliRoot, "agy-shared", "CLI Title", "file:///work/cli")
	setupDB(ideRoot, "agy-ide", "IDE Title", "file:///work/ide")
	write(t, filepath.Join(cliRoot, "brain", "agy-shared", ".system_generated", "logs", "transcript.jsonl"),
		`{"step_index":0,"type":"USER_INPUT","created_at":"2026-12-05T13:10:00Z","content":"cli prompt"}`,
	)
	write(t, filepath.Join(ideRoot, "brain", "agy-shared", ".system_generated", "logs", "transcript.jsonl"),
		`{"step_index":0,"type":"USER_INPUT","created_at":"2026-12-05T13:09:00Z","content":"dup prompt"}`,
	)
	idePath := filepath.Join(ideRoot, "brain", "agy-ide", ".system_generated", "logs", "transcript.jsonl")
	write(t, idePath,
		`{"step_index":0,"type":"USER_INPUT","created_at":"2026-12-05T13:11:00Z","content":"ide prompt"}`,
	)

	s := NewScanner(home)
	list := s.List()
	if st := s.Status(); st.Agents[2] != (AgentScan{"antigravity", 2, 2}) {
		t.Fatalf("scan status %+v", st)
	}
	if len(list) != 2 {
		t.Fatalf("expected 2 deduplicated antigravity sessions, got %+v", list)
	}
	byID := map[string]Session{}
	for _, item := range list {
		byID[item.ID] = item
	}
	if byID["agy-shared"].Title != "CLI Title" || byID["agy-ide"].Title != "IDE Title" || byID["agy-ide"].Cwd != "/work/ide" {
		t.Fatalf("unexpected antigravity sessions %+v", byID)
	}
	if err := s.Delete(idePath, nil); err != nil {
		t.Fatalf("delete antigravity ide session: %v", err)
	}
	if _, err := os.Stat(filepath.Join(ideRoot, "brain", "agy-ide")); !os.IsNotExist(err) {
		t.Fatal("antigravity ide dir still exists")
	}
}

func TestScannerReadsOtherAppsAndAccountStores(t *testing.T) {
	home := t.TempDir()
	accounts := filepath.Join(home, "state [1]")
	turn := []string{
		`{"type":"USER_INPUT","created_at":"2026-12-24T10:00:00Z","content":"<USER_REQUEST>Continue the parser</USER_REQUEST>"}`,
		`{"type":"PLANNER_RESPONSE","created_at":"2026-12-24T10:01:00Z","content":"Done."}`,
	}
	orca := filepath.Join(home, "Library", "Application Support", "orca", "agy-sessions", "chat-1")
	transcript := filepath.Join(orca, "brain", "orca-1", ".system_generated", "logs", "transcript.jsonl")
	write(t, transcript, turn...)
	write(t, filepath.Join(accounts, "antigravity-homes", "a", ".gemini", "antigravity-cli", "brain", "acct-1", ".system_generated", "logs", "transcript.jsonl"), turn...)
	db, err := sql.Open("sqlite", filepath.Join(orca, "conversation_summaries.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`CREATE TABLE conversation_summaries(conversation_id TEXT,title TEXT,preview TEXT,last_modified_time TEXT,workspace_uris TEXT,parent_conversation_id TEXT);
		INSERT INTO conversation_summaries VALUES('orca-1','Parser','','2026-12-24 10:01:00+00:00','["file:///work/app"]',''),('acct-1','Account chat','','2026-12-24 09:00:00+00:00','["file:///work/app"]','')`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	meta := func(id string) string {
		return `{"timestamp":"2026-12-24T08:00:00Z","type":"session_meta","payload":{"id":"` + id + `","cwd":"/work/app","timestamp":"2026-12-24T08:00:00Z"}}`
	}
	write(t, filepath.Join(home, ".codex", "sessions", "rollout-a.jsonl"), meta("shared"))
	write(t, filepath.Join(accounts, "codex-homes", "b", "sessions", "rollout-a.jsonl"), meta("shared"))
	write(t, filepath.Join(accounts, "codex-homes", "b", "sessions", "rollout-b.jsonl"), meta("account-codex"))
	s := NewScanner(home)
	s.AccountsDir = accounts
	got := map[string]bool{}
	for _, session := range s.List() {
		if _, duplicate := got[session.ID]; duplicate {
			t.Fatalf("%s listed twice", session.ID)
		}
		got[session.ID] = session.Foreign
	}
	want := map[string]bool{"orca-1": true, "acct-1": true, "shared": false, "account-codex": true}
	if len(got) != len(want) {
		t.Fatalf("sessions %v", got)
	}
	for id, foreign := range want {
		if value, ok := got[id]; !ok || value != foreign {
			t.Fatalf("%s: found %v foreign %v", id, ok, value)
		}
	}
	if _, exchanges, ok := s.Load(transcript); !ok || len(exchanges) != 1 || exchanges[0].Prompt != "Continue the parser" {
		t.Fatalf("transcript %v %+v", ok, exchanges)
	}
}
