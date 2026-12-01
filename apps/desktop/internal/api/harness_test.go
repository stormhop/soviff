package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func waitAgent(t *testing.T, h *Harness, id string) AgentSession {
	t.Helper()
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		s, err := h.Session(id)
		if err != nil {
			t.Fatal(err)
		}
		if s.Status != "running" {
			return s
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("agent did not finish")
	return AgentSession{}
}

func TestAPIAgentsEditAndResume(t *testing.T) {
	for _, kind := range []string{"openai", "openai-compatible", "anthropic"} {
		t.Run(kind, func(t *testing.T) {
			d := repo(t)
			var requests atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var body struct {
					Messages []json.RawMessage `json:"messages"`
					Input    []json.RawMessage `json:"input"`
					Tools    []json.RawMessage `json:"tools"`
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Error(err)
				}
				if len(body.Tools) != 5 {
					t.Errorf("missing tools: %d", len(body.Tools))
				}
				foundGitDiff := false
				for _, tool := range body.Tools {
					if strings.Contains(string(tool), `"git_diff"`) {
						foundGitDiff = true
					}
				}
				if !foundGitDiff {
					t.Error("git_diff tool missing")
				}
				if kind == "openai" {
					body.Messages = body.Input
				}
				if kind == "anthropic" {
					if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != "test-secret" {
						t.Error("invalid Anthropic request")
					}
				} else if kind == "openai" && r.URL.Path != "/v1/responses" {
					t.Error("invalid Responses endpoint")
				} else if kind == "openai-compatible" && r.URL.Path != "/v1/chat/completions" {
					t.Error("invalid Chat Completions endpoint")
				} else if r.Header.Get("Authorization") != "Bearer test-secret" {
					t.Error("invalid OpenAI request")
				}
				n := requests.Add(1)
				if n == 1 {
					args := map[string]string{"path": "hello.go", "old_text": "Value = 1", "new_text": "Value = 42"}
					if kind == "anthropic" {
						json.NewEncoder(w).Encode(map[string]any{"content": []any{map[string]any{"type": "tool_use", "id": "call1", "name": "edit_file", "input": args}}, "stop_reason": "tool_use"})
					} else if kind == "openai" {
						json.NewEncoder(w).Encode(map[string]any{"status": "completed", "output": []any{map[string]any{"type": "reasoning", "id": "reason-1", "summary": []any{}, "encrypted_content": "encrypted-test"}, map[string]any{"type": "function_call", "id": "fc-1", "call_id": "call1", "name": "edit_file", "arguments": string(rawMessage(args))}}})
					} else {
						json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": nil, "tool_calls": []any{map[string]any{"id": "call1", "type": "function", "function": map[string]any{"name": "edit_file", "arguments": string(rawMessage(args))}}}}, "finish_reason": "tool_calls"}}})
					}
					return
				}
				if n == 2 && !strings.Contains(string(body.Messages[len(body.Messages)-1]), "Updated hello.go") {
					t.Error("tool result missing")
				}
				if n == 2 && kind == "openai" && !strings.Contains(string(rawMessage(body.Input)), "encrypted-test") {
					t.Error("reasoning context lost")
				}
				if n == 3 && len(body.Messages) < 5 {
					t.Error("continuation lost conversation")
				}
				if kind == "anthropic" {
					fmt.Fprint(w, `{"content":[{"type":"text","text":"Updated the value."}],"stop_reason":"end_turn"}`)
				} else if kind == "openai" {
					fmt.Fprint(w, `{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Updated the value."}]}]}`)
				} else {
					fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"Updated the value."},"finish_reason":"stop"}]}`)
				}
			}))
			defer server.Close()
			store := &Store{Dir: t.TempDir()}
			h := NewHarness(store)
			defer h.Close()
			p := Provider{ID: kind, Name: kind, Kind: kind, BaseURL: server.URL + "/v1", Model: "test-model"}
			if err := h.Configure(AgentRequest{Providers: []Provider{p}, Keys: map[string]string{kind: "test-secret"}}); err != nil {
				t.Fatal(err)
			}
			s, err := h.Start(AgentRequest{Repo: d, Provider: kind, Prompt: "Change the value"})
			if err != nil {
				t.Fatal(err)
			}
			done := waitAgent(t, h, s.ID)
			if done.Status != "completed" {
				t.Fatalf("%+v", done)
			}
			foundEditPath := false
			for _, event := range done.Events {
				if event.Role == "tool" && event.Path == "hello.go" && event.Text == "edit_file hello.go" {
					foundEditPath = true
				}
			}
			if !foundEditPath {
				t.Fatalf("successful API edit path missing from events: %+v", done.Events)
			}
			b, _ := os.ReadFile(filepath.Join(d, "hello.go"))
			if !strings.Contains(string(b), "Value = 42") {
				t.Fatal(string(b))
			}
			diff, err := ReadDiff(Query{Repo: d, Mode: "working", Path: "hello.go"})
			if err != nil || diff.Added != 1 {
				t.Fatalf("diff: %+v %v", diff, err)
			}
			h2 := NewHarness(store)
			defer h2.Close()
			persisted, err := h2.Session(s.ID)
			if err != nil {
				t.Fatal(err)
			}
			foundEditPath = false
			for _, event := range persisted.Events {
				if event.Path == "hello.go" && event.Text == "edit_file hello.go" {
					foundEditPath = true
				}
			}
			if !foundEditPath {
				t.Fatalf("API edit path was not persisted: %+v", persisted.Events)
			}
			providers, _ := h2.Providers()
			if providers[0].HasKey {
				t.Fatal("API key survived restart")
			}
			if providers[0].Ready != (kind == "openai-compatible") {
				t.Fatalf("unexpected readiness after restart: %+v", providers[0])
			}
			if err := h2.Configure(AgentRequest{Providers: []Provider{p}, Keys: map[string]string{kind: "test-secret"}}); err != nil {
				t.Fatal(err)
			}
			p.Model = ""
			if err := h2.Configure(AgentRequest{Providers: []Provider{p}}); err != nil {
				t.Fatal(err)
			}
			if _, err := h2.Start(AgentRequest{Repo: d, ID: s.ID, Prompt: "Explain your change"}); err != nil {
				t.Fatal(err)
			}
			if done = waitAgent(t, h2, s.ID); done.Status != "completed" {
				t.Fatalf("resume: %+v", done)
			}
			files, _ := os.ReadDir(store.Dir)
			for _, file := range files {
				b, _ := os.ReadFile(filepath.Join(store.Dir, file.Name()))
				if strings.Contains(string(b), "test-secret") {
					t.Fatalf("secret in %s", file.Name())
				}
				info, _ := file.Info()
				if info.Mode().Perm() != 0600 {
					t.Fatal(info.Mode())
				}
			}
		})
	}
}

func TestSessionCanChangeProviderAndModelPerTurn(t *testing.T) {
	d := repo(t)
	type apiTurn struct {
		Model    string            `json:"model"`
		Messages []json.RawMessage `json:"messages"`
	}
	var turns []apiTurn
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request apiTurn
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			return
		}
		turns = append(turns, request)
		text := fmt.Sprintf("answer %d", len(turns))
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"choices":[{"message":{"role":"assistant","content":%q},"finish_reason":"stop"}]}`, text)
	}))
	defer server.Close()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	providers := []Provider{
		{ID: "first", Name: "First API", Kind: "openai-compatible", BaseURL: server.URL + "/v1", Model: "first-default"},
		{ID: "second", Name: "Second API", Kind: "openai-compatible", BaseURL: server.URL + "/v1", Model: "second-default"},
	}
	if err := h.Configure(AgentRequest{Providers: providers, Keys: map[string]string{"first": "test-key", "second": "test-key"}}); err != nil {
		t.Fatal(err)
	}
	modelOverride := "first-turn-model"
	started, err := h.Start(AgentRequest{Repo: d, Provider: "first", Model: &modelOverride, Prompt: "first user request"})
	if err != nil {
		t.Fatal(err)
	}
	if result := waitAgent(t, h, started.ID); result.Status != "completed" {
		t.Fatal(result.Status)
	}
	continued, err := h.Start(AgentRequest{Repo: d, ID: started.ID, Provider: "first", Prompt: "same route continuation"})
	if err != nil {
		t.Fatal(err)
	}
	if result := waitAgent(t, h, continued.ID); result.Status != "completed" {
		t.Fatal(result.Status)
	}
	if turns[0].Model != modelOverride || turns[1].Model != modelOverride || len(turns[1].Messages) < 4 {
		t.Fatalf("same route did not keep model and native context: %+v", turns[:2])
	}
	defaultModel := ""
	switched, err := h.Start(AgentRequest{Repo: d, ID: started.ID, Provider: "second", Model: &defaultModel, Prompt: "new provider request"})
	if err != nil {
		t.Fatal(err)
	}
	result := waitAgent(t, h, switched.ID)
	if result.Status != "completed" {
		t.Fatal(result.Status)
	}
	if turns[2].Model != "second-default" || len(turns[2].Messages) != 2 {
		t.Fatalf("provider switch did not start with bounded plain-text context: %+v", turns[2])
	}
	contextText := string(rawMessage(turns[2].Messages))
	for _, expected := range []string{"first user request", "same route continuation", "answer 1", "answer 2", "new provider request"} {
		if !strings.Contains(contextText, expected) {
			t.Fatalf("provider switch lost %q in %s", expected, contextText)
		}
	}
	if result.Provider != "second" || result.Model != "second-default" {
		t.Fatalf("provider/model were not updated: %+v", result)
	}
	var assistantProviders []string
	for _, event := range result.Events {
		if event.Role == "assistant" {
			assistantProviders = append(assistantProviders, event.ProviderName)
		}
	}
	if len(assistantProviders) != 3 || assistantProviders[0] != "First API" || assistantProviders[1] != "First API" || assistantProviders[2] != "Second API" {
		t.Fatalf("assistant events lost provider attribution: %v", assistantProviders)
	}
}

func TestLegacyAssistantEventsGetProviderNames(t *testing.T) {
	store := &Store{Dir: t.TempDir()}
	legacy := AgentSession{
		ID:       "legacy-session",
		Repo:     repo(t),
		Provider: "codex",
		Events:   []AgentEvent{{Role: "assistant", Text: "previous answer"}},
	}
	if err := store.write("agent-"+legacy.ID+".session.json", legacy); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(store)
	defer h.Close()
	session, err := h.Session(legacy.ID)
	if err != nil {
		t.Fatal(err)
	}
	if session.Events[0].ProviderName != "Codex CLI" {
		t.Fatalf("legacy assistant event has no provider name: %+v", session.Events[0])
	}
}

func TestAgentToolsBoundaries(t *testing.T) {
	d := repo(t)
	outside := t.TempDir()
	write(t, outside, "private.txt", "secret")
	if err := os.Symlink(outside, filepath.Join(d, "linked")); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"../private.txt", "/etc/passwd", ".git/config", "a/../.git/config", "linked/private.txt"} {
		if _, err := agentTool(d, "read_file", rawMessage(map[string]string{"path": path})); err == nil {
			t.Fatalf("read allowed: %s", path)
		}
		if _, err := agentTool(d, "write_file", rawMessage(map[string]string{"path": path, "content": "changed"})); err == nil {
			t.Fatalf("write allowed: %s", path)
		}
	}
	if _, err := agentTool(d, "write_file", rawMessage(map[string]string{"path": "hello.go", "content": "overwrite"})); err == nil {
		t.Fatal("overwrote existing file")
	}
	if _, err := agentTool(d, "edit_file", rawMessage(map[string]string{"path": "hello.go", "old_text": "missing", "new_text": "overwrite"})); err == nil {
		t.Fatal("accepted stale edit")
	}
	if _, err := agentTool(d, "write_file", rawMessage(map[string]string{"path": "new/created.txt", "content": "created"})); err != nil {
		t.Fatal(err)
	}
	result, err := agentTool(d, "list_files", rawMessage(map[string]string{"path": "new/"}))
	if err != nil || !strings.Contains(result, "created.txt") {
		t.Fatalf("%s %v", result, err)
	}
	if _, err := agentTool(d, "run_command", rawMessage(map[string]string{"path": "hello.go"})); err == nil {
		t.Fatal("unknown tool accepted")
	}
	for _, path := range []string{"../private.txt", ".git/config", "linked/private.txt"} {
		if _, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "working", "path": path})); err == nil {
			t.Fatalf("Git diff allowed: %s", path)
		}
	}
}

func TestAgentGitDiffComparisons(t *testing.T) {
	d := repo(t)
	base := run(t, d, "rev-parse", "HEAD")
	write(t, d, "hello.go", "package hello\n\nvar Value = 2\n")
	run(t, d, "add", "hello.go")
	write(t, d, "hello.go", "package hello\n\nvar Value = 3\n")
	write(t, d, "untracked.txt", "new\n")
	staged, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "staged"}))
	if err != nil || !strings.Contains(staged, "hello.go") || strings.Contains(staged, "untracked.txt") {
		t.Fatalf("staged paths: %s %v", staged, err)
	}
	unstaged, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "unstaged"}))
	if err != nil || !strings.Contains(unstaged, "hello.go") || !strings.Contains(unstaged, "untracked.txt") {
		t.Fatalf("unstaged paths: %s %v", unstaged, err)
	}
	fileDiff, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "unstaged", "path": "hello.go"}))
	if err != nil || !strings.Contains(fileDiff, "+var Value = 3") || !strings.Contains(fileDiff, "-var Value = 2") {
		t.Fatalf("unstaged diff: %s %v", fileDiff, err)
	}
	run(t, d, "commit", "-m", "Second")
	head := run(t, d, "rev-parse", "HEAD")
	historyDiff, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "commit", "base": base, "head": head, "path": "hello.go"}))
	if err != nil || !strings.Contains(historyDiff, "+var Value = 2") || !strings.Contains(historyDiff, "-var Value = 1") {
		t.Fatalf("historical diff: %s %v", historyDiff, err)
	}
	write(t, d, "empty.txt", "")
	emptyDiff, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "working", "path": "empty.txt"}))
	if err != nil || !strings.Contains(emptyDiff, "file is empty") {
		t.Fatalf("empty diff: %s %v", emptyDiff, err)
	}
	write(t, d, "binary.bin", "\x00\x01")
	binaryDiff, err := agentTool(d, "git_diff", rawMessage(map[string]string{"mode": "working", "path": "binary.bin"}))
	if err != nil || !strings.Contains(binaryDiff, "Binary file") {
		t.Fatalf("binary diff: %s %v", binaryDiff, err)
	}
}

func TestAgentCancellationAndExclusion(t *testing.T) {
	d := repo(t)
	entered := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(entered)
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}))
	defer server.Close()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	p := Provider{ID: "api", Name: "API", Kind: "openai", BaseURL: server.URL, Model: "test"}
	if err := h.Configure(AgentRequest{Providers: []Provider{p}, Keys: map[string]string{"api": "key"}}); err != nil {
		t.Fatal(err)
	}
	s, err := h.Start(AgentRequest{Repo: d, Provider: "api", Prompt: "work"})
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("API did not start")
	}
	if _, err := h.Start(AgentRequest{Repo: d, Provider: "api", Prompt: "second"}); err == nil {
		t.Fatal("concurrent writer allowed")
	}
	if err := h.Cancel(s.ID); err != nil {
		t.Fatal(err)
	}
	if s = waitAgent(t, h, s.ID); s.Status != "stopped" {
		t.Fatalf("%+v", s)
	}
}

func TestCLIStreamAndResume(t *testing.T) {
	for _, kind := range []string{"codex", "claude"} {
		t.Run(kind, func(t *testing.T) {
			d := repo(t)
			bin := filepath.Join(t.TempDir(), "agent")
			script := "#!/bin/sh\ncat >/dev/null\nprintf '%s\\n' '{\"type\":\"thread.started\",\"thread_id\":\"remote-test\"}' '{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"Done\"}}'\nprintf '%s\\n' \"$@\" > arguments.txt\n"
			if kind == "claude" {
				script = "#!/bin/sh\ncat >/dev/null\nprintf '%s\\n' '{\"type\":\"system\",\"subtype\":\"init\",\"session_id\":\"remote-test\"}' '{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"Done\"}]}}' '{\"type\":\"result\",\"result\":\"Done\",\"is_error\":false}'\nprintf '%s\\n' \"$@\" > arguments.txt\n"
			}
			if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			h := NewHarness(&Store{Dir: t.TempDir()})
			defer h.Close()
			if err := h.Configure(AgentRequest{Providers: []Provider{{ID: kind, Name: kind, Kind: kind, Binary: bin}}}); err != nil {
				t.Fatal(err)
			}
			s, err := h.Start(AgentRequest{Repo: d, Provider: kind, Prompt: "task"})
			if err != nil {
				t.Fatal(err)
			}
			s = waitAgent(t, h, s.ID)
			if s.Status != "completed" || s.RemoteID != "remote-test" {
				t.Fatalf("%+v", s)
			}
			answers := 0
			for _, e := range s.Events {
				if e.Role == "assistant" && e.Text == "Done" {
					answers++
				}
			}
			if answers != 1 {
				t.Fatalf("expected one assistant answer, got %d", answers)
			}
			if _, err := h.Start(AgentRequest{Repo: d, ID: s.ID, Prompt: "follow up"}); err != nil {
				t.Fatal(err)
			}
			if s = waitAgent(t, h, s.ID); s.Status != "completed" {
				t.Fatalf("%+v", s)
			}
			args, _ := os.ReadFile(filepath.Join(d, "arguments.txt"))
			if !strings.Contains(string(args), "remote-test") {
				t.Fatal(string(args))
			}
			if kind == "codex" && !strings.Contains(string(args), `sandbox_mode="workspace-write"`) {
				t.Fatal(string(args))
			}
			if kind == "claude" && !strings.Contains(string(args), "--resume") {
				t.Fatal(string(args))
			}
		})
	}
}

func TestIsolatedTaskWorktreeAndResume(t *testing.T) {
	source := repo(t)
	sourceRoot, err := Root(source)
	if err != nil {
		t.Fatal(err)
	}
	base := run(t, source, "rev-parse", "HEAD")
	bin := filepath.Join(t.TempDir(), "codex")
	script := "#!/bin/sh\nprintf '%s\\n' \"$PWD\" >> working-directories.txt\nprintf '%s\\n' '{\"type\":\"thread.started\",\"thread_id\":\"worktree-session\"}' '{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"Done\"}}'\n"
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	store := &Store{Dir: t.TempDir()}
	h := NewHarness(store)
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	started, err := h.Start(AgentRequest{Repo: source, Provider: "codex", Prompt: "first", Isolated: true})
	if err != nil {
		t.Fatal(err)
	}
	if started.Repo != sourceRoot || started.WorktreePath == "" || started.WorktreeBranch == "" || started.BaseCommit != base {
		t.Fatalf("incomplete isolated session metadata: %+v", started)
	}
	if done := waitAgent(t, h, started.ID); done.Status != "completed" {
		t.Fatalf("first turn: %+v", done)
	}
	if _, err := os.Stat(filepath.Join(source, "working-directories.txt")); !os.IsNotExist(err) {
		t.Fatal("CLI wrote into the source repository")
	}
	workdirs, err := os.ReadFile(filepath.Join(started.WorktreePath, "working-directories.txt"))
	if err != nil || !strings.Contains(string(workdirs), started.WorktreePath) {
		t.Fatalf("CLI did not run in task worktree: %q %v", workdirs, err)
	}
	h.Close()

	h = NewHarness(store)
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	resumed, err := h.Start(AgentRequest{Repo: source, ID: started.ID, Prompt: "second"})
	if err != nil {
		t.Fatal(err)
	}
	if resumed.WorktreePath != started.WorktreePath || resumed.WorktreeBranch != started.WorktreeBranch || resumed.BaseCommit != base {
		t.Fatalf("resume changed the task worktree: %+v", resumed)
	}
	if done := waitAgent(t, h, resumed.ID); done.Status != "completed" {
		t.Fatalf("second turn: %+v", done)
	}
	workdirs, err = os.ReadFile(filepath.Join(started.WorktreePath, "working-directories.txt"))
	if err != nil || strings.Count(string(workdirs), started.WorktreePath) != 2 {
		t.Fatalf("resume did not reuse task worktree: %q %v", workdirs, err)
	}
}

func TestIsolatedTaskRejectsUnavailableWorktree(t *testing.T) {
	source := repo(t)
	store := &Store{Dir: t.TempDir()}
	saved := AgentSession{ID: "missing-worktree", Repo: source, WorktreePath: filepath.Join(t.TempDir(), "removed"), WorktreeBranch: "hunklo/task-missing", BaseCommit: run(t, source, "rev-parse", "HEAD"), Provider: "codex", Status: "interrupted"}
	if err := store.write("agent-"+saved.ID+".session.json", saved); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(store)
	defer h.Close()
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\ntouch source-was-modified\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Start(AgentRequest{Repo: source, ID: saved.ID, Prompt: "continue"}); err == nil {
		t.Fatal("resumed session without its worktree")
	}
	if _, err := os.Stat(filepath.Join(source, "source-was-modified")); !os.IsNotExist(err) {
		t.Fatal("missing worktree fell back to the source repository")
	}
}

func TestIsolatedTaskUsesRepositoryWithCustomRemoteName(t *testing.T) {
	source := repo(t)
	run(t, source, "branch", "-m", "release/stable")
	run(t, source, "remote", "add", "team-origin", "https://git.example.invalid/team/project.git")
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nprintf '%s\\n' '{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"Done\"}}'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	session, err := h.Start(AgentRequest{Repo: source, Provider: "codex", Prompt: "task", Isolated: true})
	if err != nil {
		t.Fatal(err)
	}
	if done := waitAgent(t, h, session.ID); done.Status != "completed" {
		t.Fatalf("task with custom remote failed: %+v", done)
	}
	if session.WorktreePath == "" || session.Repo == "" {
		t.Fatalf("unexpected task worktree: %+v", session)
	}
	if remotes := run(t, source, "remote"); remotes != "team-origin" {
		t.Fatalf("remote configuration changed: %q", remotes)
	}
}

func TestIsolatedTaskRejectsStoreSymlinkIntoSourceRepository(t *testing.T) {
	source := repo(t)
	storeDir := t.TempDir()
	if err := os.Symlink(source, filepath.Join(storeDir, "worktrees")); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: storeDir})
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Start(AgentRequest{Repo: source, Provider: "codex", Prompt: "task", Isolated: true}); err == nil {
		t.Fatal("accepted a worktree directory symlink into the source repository")
	}
	entries, err := os.ReadDir(source)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if entry.Name() != "hello.go" && entry.Name() != ".git" {
			t.Fatalf("created unexpected source-repository entry %q", entry.Name())
		}
	}
}

func TestIsolatedTaskPreservesPostCheckoutHookChanges(t *testing.T) {
	source := repo(t)
	hookPath := filepath.Join(source, ".git", "hooks", "post-checkout")
	if err := os.WriteFile(hookPath, []byte("#!/bin/sh\nprintf '%s\\n' 'hook change' > hook.txt\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	_, err := h.Start(AgentRequest{Repo: source, Provider: "codex", Prompt: "task", Isolated: true})
	if err == nil || !strings.Contains(err.Error(), "Create task worktree") {
		t.Fatalf("expected post-checkout hook changes to be preserved: %v", err)
	}
	parts := strings.SplitN(err.Error(), "; task files remain at ", 2)
	if len(parts) != 2 {
		t.Fatalf("unexpected task creation error: %v", err)
	}
	path := strings.SplitN(parts[1], ": worktree contains changes", 2)[0]
	content, readErr := os.ReadFile(filepath.Join(path, "hook.txt"))
	if readErr != nil || strings.TrimSpace(string(content)) != "hook change" {
		t.Fatalf("hook edits were not preserved at %s: %q %v", path, content, readErr)
	}
	run(t, source, "worktree", "remove", "--force", path)
}

func TestIsolatedTaskPreservesCommitFromFailedPostCheckoutHook(t *testing.T) {
	source := repo(t)
	base := run(t, source, "rev-parse", "HEAD")
	hookPath := filepath.Join(source, ".git", "hooks", "post-checkout")
	if err := os.WriteFile(hookPath, []byte("#!/bin/sh\nprintf '%s\\n' 'hook change' > hook.txt\ngit add hook.txt\ngit commit -m 'hook commit'\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	_, err := h.Start(AgentRequest{Repo: source, Provider: "codex", Prompt: "task", Isolated: true})
	if err == nil || !strings.Contains(err.Error(), "worktree contains a commit created during checkout") {
		t.Fatalf("expected hook commit to be preserved: %v", err)
	}
	parts := strings.SplitN(err.Error(), "; task files remain at ", 2)
	if len(parts) != 2 {
		t.Fatalf("unexpected task creation error: %v", err)
	}
	path := strings.SplitN(parts[1], ": worktree contains a commit created during checkout", 2)[0]
	head := run(t, path, "rev-parse", "HEAD")
	if head == base || run(t, path, "log", "-1", "--format=%s") != "hook commit" {
		t.Fatalf("hook-created commit was lost: %s", head)
	}
	if sourceHead := run(t, source, "rev-parse", "HEAD"); sourceHead != base {
		t.Fatalf("source branch moved: %s", sourceHead)
	}
	run(t, source, "worktree", "remove", "--force", path)
}

func TestSlowWorktreePreparationDoesNotBlockHarnessAndCloseWaits(t *testing.T) {
	source := repo(t)
	storeDir := t.TempDir()
	marker := filepath.Join(storeDir, "hook-started")
	hookPath := filepath.Join(source, ".git", "hooks", "post-checkout")
	hook := "#!/bin/sh\nprintf started > " + strconv.Quote(marker) + "\nsleep 10\n"
	if err := os.WriteFile(hookPath, []byte(hook), 0700); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: storeDir})
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	cancelled := make(chan struct{})
	var cancelOnce sync.Once
	h.mu.Lock()
	h.sessions["active-session"] = &AgentSession{ID: "active-session", Repo: source, Status: "running"}
	h.active["active-session"] = func() { cancelOnce.Do(func() { close(cancelled) }) }
	h.mu.Unlock()
	startResult := make(chan error, 1)
	go func() {
		_, err := h.Start(AgentRequest{Repo: source, Provider: "codex", Prompt: "task", Isolated: true})
		startResult <- err
	}()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(marker); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := os.Stat(marker); err != nil {
		h.Close()
		t.Fatal("post-checkout hook did not start")
	}
	if err := h.Cancel("active-session"); err != nil {
		h.Close()
		t.Fatalf("cancel blocked during worktree preparation: %v", err)
	}
	select {
	case <-cancelled:
	case <-time.After(time.Second):
		h.Close()
		t.Fatal("active session was not cancelled promptly")
	}
	if _, err := h.Session("active-session"); err != nil {
		h.Close()
		t.Fatalf("session read blocked during worktree preparation: %v", err)
	}
	closeDone := make(chan struct{})
	closeStart := time.Now()
	go func() {
		h.Close()
		close(closeDone)
	}()
	select {
	case <-closeDone:
		if time.Since(closeStart) > 3*time.Second {
			t.Fatal("Close did not cancel the checkout hook promptly")
		}
	case <-time.After(4 * time.Second):
		t.Fatal("Close did not wait for isolated worktree preparation")
	}
	select {
	case err := <-startResult:
		if err == nil {
			t.Fatal("Start succeeded after Close")
		}
	case <-time.After(time.Second):
		t.Fatal("Start did not return after Close")
	}
	worktrees := run(t, source, "worktree", "list", "--porcelain")
	if strings.Count(worktrees, "worktree ") != 1 {
		t.Fatalf("Close left an unowned task worktree: %s", worktrees)
	}
}

func TestCLIFileActivityPathsAreCanonicalAndPersisted(t *testing.T) {
	d := repo(t)
	store := &Store{Dir: t.TempDir()}
	h := NewHarness(store)
	s := &AgentSession{ID: "file-events", Repo: d, Events: []AgentEvent{}}
	outside := filepath.Join(t.TempDir(), "outside.txt")
	h.sessions[s.ID] = s
	if err := h.persist(s); err != nil {
		t.Fatal(err)
	}
	codex := map[string]any{
		"type": "item.completed",
		"item": map[string]any{
			"type": "file_change",
			"changes": []any{
				map[string]string{"kind": "update", "path": filepath.Join(d, "hello.go")},
				map[string]string{"kind": "delete", "path": "deleted.txt"},
				map[string]string{"kind": "add", "path": outside},
				map[string]string{"kind": "add", "path": ".git/config"},
			},
		},
	}
	h.cliEvent(s, rawMessage(codex))
	claude := map[string]any{
		"type": "assistant",
		"message": map[string]any{
			"content": []any{
				map[string]any{"type": "tool_use", "name": "Edit", "input": map[string]string{"file_path": filepath.Join(d, "hello.go"), "old_string": "secret", "new_string": "changed"}},
				map[string]any{"type": "tool_use", "name": "Write", "input": map[string]string{"file_path": outside, "content": "private content"}},
				map[string]any{"type": "tool_use", "name": "Read", "input": map[string]string{"file_path": "hello.go"}},
			},
		},
	}
	h.cliEvent(s, rawMessage(claude))
	if err := h.persist(s); err != nil {
		t.Fatal(err)
	}
	loadedHarness := NewHarness(store)
	defer loadedHarness.Close()
	loaded, err := loadedHarness.Session(s.ID)
	if err != nil {
		t.Fatal(err)
	}
	paths := map[string]int{}
	for _, event := range loaded.Events {
		if event.Path != "" {
			paths[event.Path]++
		}
		if strings.Contains(event.Text, "private content") || strings.Contains(event.Text, "old_string") {
			t.Fatal("Claude Write content was stored")
		}
		if strings.Contains(event.Text, outside) || strings.Contains(event.Text, ".git/config") {
			t.Fatalf("outside or metadata path was stored: %+v", event)
		}
	}
	if paths["hello.go"] != 2 || paths["deleted.txt"] != 1 || len(paths) != 2 {
		t.Fatalf("unexpected canonical paths: %+v, events: %+v", paths, loaded.Events)
	}
	if len(loaded.Events) != 7 || loaded.Events[4].Text != "Edit" || loaded.Events[5].Text != "Write" || loaded.Events[6].Role != "tool" || !strings.Contains(loaded.Events[6].Text, `"file_path":"hello.go"`) {
		t.Fatalf("unexpected persisted event payloads: %+v", loaded.Events)
	}
}

func TestCLICancelKillsProcessGroup(t *testing.T) {
	d := repo(t)
	bin := filepath.Join(t.TempDir(), "agent")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\ncat >/dev/null\nprintf '%s\\n' '{\"type\":\"thread.started\",\"thread_id\":\"waiting\"}'\nsleep 20\nprintf escaped > escaped.txt\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "cli", Name: "CLI", Kind: "codex", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	s, err := h.Start(AgentRequest{Repo: d, Provider: "cli", Prompt: "wait"})
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		s, _ = h.Session(s.ID)
		if s.RemoteID != "" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if s.RemoteID == "" {
		t.Fatal("CLI never started")
	}
	if err := h.Cancel(s.ID); err != nil {
		t.Fatal(err)
	}
	if s = waitAgent(t, h, s.ID); s.Status != "stopped" {
		t.Fatalf("%+v", s)
	}
	if _, err := os.Stat(filepath.Join(d, "escaped.txt")); !os.IsNotExist(err) {
		t.Fatal("process survived cancellation")
	}
}

func TestAgentAPIOriginAndErrors(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	for _, endpoint := range []string{"providers", "configure", "check-provider", "models", "sessions", "session", "start", "cancel"} {
		req := httptest.NewRequest("POST", "http://localhost/api/agent/"+endpoint, strings.NewReader(`{}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", "http://untrusted.example")
		w := httptest.NewRecorder()
		a.ServeHTTP(w, req)
		if w.Code != 403 {
			t.Fatalf("%s: %d", endpoint, w.Code)
		}
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(401)
		fmt.Fprint(w, `{"error":{"message":"bad secret-key"}}`)
	}))
	defer server.Close()
	_, err := agentHTTP(context.Background(), Provider{Name: "Test", Kind: "openai", BaseURL: server.URL}, "secret-key", map[string]any{})
	if err == nil || strings.Contains(err.Error(), "secret-key") {
		t.Fatal(err)
	}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "bad", Name: "Bad", Kind: "openai", BaseURL: "http://external.example"}}}); err == nil {
		t.Fatal("insecure external endpoint accepted")
	}
}

func TestAgentModelsReturnsStructuredProviderFailure(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	body := `{"agent":{"providers":[{"id":"fixture","name":"Fixture","kind":"openai","baseURL":"https://api.example.test/v1","model":"model-a"}]}}`
	req := httptest.NewRequest("POST", "http://localhost/api/agent/models", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	a.ServeHTTP(recorder, req)
	var result ProviderCheck
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if recorder.Code != http.StatusOK || result.OK || !strings.Contains(result.Detail, "Enter an API key") || result.Models == nil {
		t.Fatalf("status %d result %+v", recorder.Code, result)
	}
}

func TestAgentCheckProviderReturnsStructuredFailure(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	body := `{"agent":{"providers":[{"id":"fixture","name":"Fixture","kind":"openai","baseURL":"https://api.example.test/v1","model":"model-a"}]}}`
	req := httptest.NewRequest("POST", "http://localhost/api/agent/check-provider", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	a.ServeHTTP(recorder, req)
	var result ProviderCheck
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if recorder.Code != http.StatusOK || result.OK || !strings.Contains(result.Detail, "Enter an API key") || result.Models == nil {
		t.Fatalf("status %d result %+v", recorder.Code, result)
	}
}

func TestAgentRecoveryAndReportedFailure(t *testing.T) {
	d := repo(t)
	store := &Store{Dir: t.TempDir()}
	saved := AgentSession{ID: "interrupted", Repo: d, Provider: "codex", Status: "running", RemoteID: "provider-session", Events: []AgentEvent{}}
	if err := store.write("agent-interrupted.session.json", saved); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(store)
	s, err := h.Session(saved.ID)
	if err != nil || s.Status != "interrupted" || s.RemoteID != "provider-session" {
		t.Fatalf("%+v %v", s, err)
	}
	bin := filepath.Join(t.TempDir(), "agent")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\ncat >/dev/null\nprintf '%s\\n' '{\"type\":\"result\",\"is_error\":true,\"result\":\"Authentication failed\"}'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := h.Configure(AgentRequest{Providers: []Provider{{ID: "claude", Name: "Claude", Kind: "claude", Binary: bin}}}); err != nil {
		t.Fatal(err)
	}
	s, err = h.Start(AgentRequest{Repo: d, Provider: "claude", Prompt: "task"})
	if err != nil {
		t.Fatal(err)
	}
	if s = waitAgent(t, h, s.ID); s.Status != "failed" {
		t.Fatalf("%+v", s)
	}
	h.Close()
	if _, err := h.Start(AgentRequest{Repo: d, Provider: "claude", Prompt: "task"}); err == nil {
		t.Fatal("harness accepted a task after shutdown")
	}
}
