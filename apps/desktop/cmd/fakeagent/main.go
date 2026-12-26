package main

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type rpcMsg struct {
	JSONRPC string          `json:"jsonrpc,omitempty"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   json.RawMessage `json:"error,omitempty"`
}

type scenarioStep struct {
	Args         []string `json:"args,omitempty"`
	When         string   `json:"when,omitempty"`
	Op           string   `json:"op"`
	MS           int      `json:"ms,omitempty"`
	Text         string   `json:"text,omitempty"`
	Kind         string   `json:"kind,omitempty"`
	Command      string   `json:"command,omitempty"`
	Output       string   `json:"output,omitempty"`
	ExitCode     int      `json:"exitCode,omitempty"`
	Path         string   `json:"path,omitempty"`
	Content      string   `json:"content,omitempty"`
	Write        bool     `json:"write,omitempty"`
	Reason       string   `json:"reason,omitempty"`
	AlwaysAsk    bool     `json:"always_ask,omitempty"`
	AfterAccept  string   `json:"after_accept,omitempty"`
	AfterDecline string   `json:"after_decline,omitempty"`
	Input        int      `json:"input,omitempty"`
	OutputTok    int      `json:"output_tokens,omitempty"`
	Cached       int      `json:"cached,omitempty"`
	Context      int      `json:"context,omitempty"`
	Window       int      `json:"window,omitempty"`
	Message      string   `json:"message,omitempty"`
	Code         string   `json:"code,omitempty"`
	Explanation  string   `json:"explanation,omitempty"`
	Steps        []struct {
		Step   string `json:"step"`
		Status string `json:"status"`
	} `json:"steps,omitempty"`
}

type server struct {
	writeMu      sync.Mutex
	mu           sync.Mutex
	turns        [][]scenarioStep
	history      []string
	turnCount    int
	threadID     string
	resumed      bool
	sessionAllow bool
	nextReqID    atomic.Int64
	pendingResp  map[int64]chan json.RawMessage
	interruptCh  chan struct{}
	answerCh     chan string
	cwd          string
	goal         fakeGoal
}

func (s *server) send(v any) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	b = append(b, '\n')
	s.writeMu.Lock()
	_, _ = os.Stdout.Write(b)
	s.writeMu.Unlock()
}

func (s *server) reply(id json.RawMessage, result any) {
	s.send(map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"result":  result,
	})
}

func (s *server) notify(method string, params any) {
	s.send(map[string]any{
		"jsonrpc": "2.0",
		"method":  method,
		"params":  params,
	})
}

func (s *server) serverRequest(method string, params any, cancel <-chan struct{}) (json.RawMessage, bool) {
	id := s.nextReqID.Add(1)
	ch := make(chan json.RawMessage, 1)
	s.mu.Lock()
	s.pendingResp[id] = ch
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.pendingResp, id)
		s.mu.Unlock()
	}()
	s.send(map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"method":  method,
		"params":  params,
	})
	select {
	case res := <-ch:
		return res, true
	case <-cancel:
		return nil, false
	}
}

func loadScenario(path string) [][]scenarioStep {
	if path == "" {
		return nil
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	turns := [][]scenarioStep{{}}
	scanner := bufio.NewScanner(bytes.NewReader(b))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var step scenarioStep
		if json.Unmarshal([]byte(line), &step) != nil {
			continue
		}
		if step.Op == "turn_separator" {
			turns = append(turns, []scenarioStep{})
			continue
		}
		turns[len(turns)-1] = append(turns[len(turns)-1], step)
	}
	return turns
}

func main() {
	args := os.Args[1:]
	if scriptCLI(args) {
		return
	}
	name := strings.TrimSuffix(filepath.Base(os.Args[0]), ".exe")
	if parityCLI(name, args) {
		return
	}
	modelName := "fake-pro"
	if name == "codex" {
		modelName = "gpt-5.5"
	}
	if configured := os.Getenv("SOVIFF_FAKE_MODEL"); configured != "" {
		modelName = configured
	}
	if len(args) > 0 && args[0] == "app-server" {
		args = args[1:]
	}
	fs := flag.NewFlagSet("fakeagent", flag.ContinueOnError)
	scenarioFlag := fs.String("scenario", "", "")
	_ = fs.Parse(args)
	scenarioPath := *scenarioFlag
	if scenarioPath == "" {
		scenarioPath = os.Getenv("SOVIFF_FAKE_SCENARIO")
	}
	wd, _ := os.Getwd()
	srv := &server{
		turns:       loadScenario(scenarioPath),
		pendingResp: map[int64]chan json.RawMessage{},
		cwd:         wd,
	}
	srv.nextReqID.Store(1000)

	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var msg rpcMsg
		if json.Unmarshal(line, &msg) != nil {
			continue
		}
		hasID := len(msg.ID) > 0 && string(msg.ID) != "null"
		if hasID && msg.Method == "" {
			var numID int64
			if json.Unmarshal(msg.ID, &numID) == nil {
				srv.mu.Lock()
				ch, ok := srv.pendingResp[numID]
				if ok {
					delete(srv.pendingResp, numID)
				}
				srv.mu.Unlock()
				if ok {
					ch <- msg.Result
				}
			}
			continue
		}
		if srv.handleGoal(msg) {
			continue
		}
		switch msg.Method {
		case "initialize":
			srv.reply(msg.ID, map[string]any{"userAgent": "fakeagent/1.0"})
		case "initialized":
		case "config/read":
			srv.reply(msg.ID, map[string]any{"config": map[string]string{"model": modelName}})
		case "model/list":
			efforts := []map[string]string{}
			for _, level := range []string{"low", "medium", "high", "xhigh", "max", "ultra"} {
				efforts = append(efforts, map[string]string{"reasoningEffort": level})
			}
			srv.reply(msg.ID, map[string]any{
				"data": []map[string]any{
					{
						"id": modelName, "model": modelName, "displayName": "Fake Agent Model", "description": "A fixture model with configurable reasoning and service tiers.", "isDefault": true,
						"defaultReasoningEffort": "medium", "supportedReasoningEfforts": efforts,
						"serviceTiers": []map[string]string{{"id": "priority", "name": "Fast", "description": "1.5x speed"}},
					},
					{"id": "fake-mini", "displayName": "Fake Mini", "description": "A lighter model for quick tasks.", "supportedReasoningEfforts": efforts[:2], "defaultReasoningEffort": "low", "serviceTiers": []map[string]string{{"id": "priority", "name": "Fast", "description": "1.5x speed"}}},
					{"id": "fake-pro", "displayName": "Fake Pro", "description": "A fixture model for complex tasks.", "supportedReasoningEfforts": efforts, "serviceTiers": []map[string]string{{"id": "priority", "name": "Fast", "description": "1.5x speed"}}},
					{"id": "fake-fast", "displayName": "Fake Fast", "description": "A fixture model optimized for speed.", "supportedReasoningEfforts": efforts[:2], "serviceTiers": []map[string]string{{"id": "priority", "name": "Fast", "description": "1.5x speed"}}},
					{"id": "fake-archive", "displayName": "Fake Archive", "description": "A fixture model shown under Other models.", "supportedReasoningEfforts": efforts, "serviceTiers": []map[string]string{{"id": "priority", "name": "Fast", "description": "1.5x speed"}}},
					{"id": "fake-legacy", "displayName": "Fake Legacy", "description": "A fixture legacy model.", "supportedReasoningEfforts": efforts[:2], "serviceTiers": []map[string]string{{"id": "priority", "name": "Fast", "description": "1.5x speed"}}},
				},
			})
		case "thread/start":
			var p struct {
				Cwd string `json:"cwd"`
			}
			_ = json.Unmarshal(msg.Params, &p)
			srv.mu.Lock()
			if p.Cwd != "" {
				srv.cwd = p.Cwd
			}
			srv.threadID = fmt.Sprintf("fake-thread-%d", time.Now().UnixNano())
			srv.resumed = false
			tid := srv.threadID
			srv.mu.Unlock()
			response := map[string]any{"thread": map[string]any{"id": tid}}
			if os.Getenv("SOVIFF_FAKE_MODEL") != "" {
				response["model"] = modelName
			}
			srv.reply(msg.ID, response)
		case "thread/resume":
			var p struct {
				ThreadID string `json:"threadId"`
				Cwd      string `json:"cwd"`
			}
			_ = json.Unmarshal(msg.Params, &p)
			srv.mu.Lock()
			if p.Cwd != "" {
				srv.cwd = p.Cwd
			}
			if p.ThreadID != "" {
				srv.threadID = p.ThreadID
				if _, cursor, ok := strings.Cut(p.ThreadID, "."); ok && strings.HasPrefix(p.ThreadID, "fork-") {
					raw, _ := base64.RawURLEncoding.DecodeString(cursor)
					_ = json.Unmarshal(raw, &srv.history)
					for _, id := range srv.history {
						var n int
						fmt.Sscanf(id, "turn-%d", &n)
						srv.turnCount = max(srv.turnCount, n)
					}
				}
			} else if srv.threadID == "" {
				srv.threadID = "fake-thread-resumed"
			}
			srv.resumed = true
			tid := srv.threadID
			srv.mu.Unlock()
			srv.restoreGoal()
			srv.reply(msg.ID, map[string]any{"thread": map[string]any{"id": tid}})
		case "thread/read":
			srv.reply(msg.ID, map[string]any{"thread": map[string]any{"id": srv.threadID, "status": map[string]string{"type": "idle"}}})
		case "thread/turns/list":
			list := []map[string]string{}
			for i := len(srv.history) - 1; i >= 0; i-- {
				list = append(list, map[string]string{"id": srv.history[i]})
			}
			srv.reply(msg.ID, map[string]any{"data": list})
		case "thread/fork":
			var p struct{ ThreadID, LastTurnID string }
			_ = json.Unmarshal(msg.Params, &p)
			idx := slices.Index(srv.history, p.LastTurnID)
			if idx < 0 || p.ThreadID != srv.threadID {
				srv.send(map[string]any{"id": msg.ID, "error": map[string]any{"code": -32602, "message": "Unknown fork point"}})
				continue
			}
			cursor, _ := json.Marshal(srv.history[:idx+1])
			srv.reply(msg.ID, map[string]any{"thread": map[string]string{"id": fmt.Sprintf("fork-%d.%s", time.Now().UnixNano(), base64.RawURLEncoding.EncodeToString(cursor))}})
		case "thread/revert":
			var p struct {
				BeforeTurnID string `json:"beforeTurnId"`
			}
			var n int
			if json.Unmarshal(msg.Params, &p) != nil {
				p.BeforeTurnID = ""
			}
			if _, err := fmt.Sscanf(p.BeforeTurnID, "turn-%d", &n); err != nil || n < 1 || p.BeforeTurnID != fmt.Sprintf("turn-%d", n) {
				srv.send(map[string]any{"jsonrpc": "2.0", "id": msg.ID, "error": map[string]any{"code": -32602, "message": "Unknown provider turn"}})
				continue
			}
			for i, id := range srv.history {
				if id == p.BeforeTurnID {
					srv.history = srv.history[:i]
					break
				}
			}
			srv.reply(msg.ID, map[string]any{"thread": map[string]any{"id": srv.threadID}})
		case "thread/compact/start":
			srv.mu.Lock()
			tid := srv.threadID
			srv.mu.Unlock()
			srv.notify("thread/compacted", map[string]any{"threadId": tid})
			srv.reply(msg.ID, map[string]any{})
		case "thread/sample":
			text := ""
			if len(srv.turns) > 0 && srv.turnCount > 0 {
				for _, step := range srv.turns[min(srv.turnCount, len(srv.turns))-1] {
					if step.Op == "suggestion" {
						text = step.Text
					}
				}
			}
			srv.reply(msg.ID, map[string]any{"text": text})
		case "turn/steer":
			var p struct {
				ExpectedTurnID string                  `json:"expectedTurnId"`
				Input          []struct{ Text string } `json:"input"`
			}
			_ = json.Unmarshal(msg.Params, &p)
			srv.mu.Lock()
			current := fmt.Sprintf("turn-%d", srv.turnCount)
			answer := srv.answerCh
			srv.mu.Unlock()
			if p.ExpectedTurnID != current {
				srv.send(map[string]any{"id": msg.ID, "error": map[string]any{"code": -32602, "message": "Turn changed"}})
				continue
			}
			srv.reply(msg.ID, map[string]any{"turnId": current})
			if answer != nil && len(p.Input) > 0 {
				select {
				case answer <- p.Input[0].Text:
				default:
				}
			}
		case "turn/interrupt":
			srv.mu.Lock()
			ch := srv.interruptCh
			srv.interruptCh = nil
			srv.mu.Unlock()
			if ch != nil {
				close(ch)
			}
			srv.reply(msg.ID, map[string]any{})
		case "turn/start":
			var p struct {
				ThreadID       string `json:"threadId"`
				Cwd            string `json:"cwd"`
				Model          string `json:"model"`
				Effort         string `json:"effort"`
				ServiceTier    string `json:"serviceTier"`
				ApprovalPolicy string `json:"approvalPolicy"`
				SandboxPolicy  struct {
					Type string `json:"type"`
				} `json:"sandboxPolicy"`
				Input []struct {
					Type string `json:"type"`
					Text string `json:"text"`
				} `json:"input"`
			}
			_ = json.Unmarshal(msg.Params, &p)
			prompt := ""
			for _, inp := range p.Input {
				if inp.Text != "" {
					prompt += inp.Text
				}
			}
			srv.mu.Lock()
			if p.Cwd != "" {
				srv.cwd = p.Cwd
			}
			srv.turnCount++
			turnIdx := srv.turnCount
			tid := srv.threadID
			if tid == "" {
				tid = p.ThreadID
			}
			intCh := make(chan struct{})
			srv.interruptCh = intCh
			srv.mu.Unlock()

			turnID := fmt.Sprintf("turn-%d", turnIdx)
			srv.history = append(srv.history, turnID)
			srv.reply(msg.ID, map[string]any{
				"turn": map[string]any{"id": turnID, "status": "inProgress"},
			})
			go srv.runTurn(tid, turnID, turnIdx, prompt, p.Model, p.Effort, p.ServiceTier, p.ApprovalPolicy, p.SandboxPolicy.Type, intCh)
		}
	}
}

func (s *server) runTurn(tid, turnID string, turnIdx int, prompt, modelName, effort, tier, approvalPolicy, sandboxType string, interruptCh <-chan struct{}) {
	var steps []scenarioStep
	if len(s.turns) > 0 {
		idx := turnIdx - 1
		if idx >= len(s.turns) {
			idx = len(s.turns) - 1
		}
		steps = s.turns[idx]
	} else {
		steps = []scenarioStep{
			{Op: "text_delta", Text: "Echo: "},
			{Op: "sleep", MS: 20},
			{Op: "text_delta", Text: prompt},
			{Op: "usage", Input: 120, OutputTok: 40, Context: 160, Window: 200000},
		}
	}

	var msgItemID string
	var msgBuf strings.Builder
	var reasonItemID string
	var reasonBuf strings.Builder
	flushText := func() {
		if msgItemID != "" {
			s.notify("item/completed", map[string]any{
				"threadId": tid,
				"turnId":   turnID,
				"item": map[string]any{
					"id":   msgItemID,
					"type": "agentMessage",
					"text": msgBuf.String(),
				},
			})
			msgItemID = ""
			msgBuf.Reset()
		}
	}
	flushReason := func() {
		if reasonItemID != "" {
			s.notify("item/completed", map[string]any{
				"threadId": tid,
				"turnId":   turnID,
				"item": map[string]any{
					"id":      reasonItemID,
					"type":    "reasoning",
					"content": []string{reasonBuf.String()},
				},
			})
			reasonItemID = ""
			reasonBuf.Reset()
		}
	}

	status := "completed"
	var turnErrMsg string

	values := map[string]string{}
	for _, word := range strings.Fields(prompt) {
		if strings.HasPrefix(word, "dispatch_") && values["dispatchId"] == "" {
			values["dispatchId"] = word
		}
		if strings.HasPrefix(word, "task_") && values["taskId"] == "" {
			values["taskId"] = word
		}
	}
	for i, step := range steps {
		if step.When != "" && !strings.HasPrefix(prompt, step.When) {
			continue
		}
		select {
		case <-interruptCh:
			status = "interrupted"
		default:
		}
		if status != "completed" {
			break
		}

		if step.Op == "team_result" {
			step.Op = "text_delta"
			step.Text = "\n" + step.Text + "\nSOVIFF_RESULT " + values["dispatchId"] + " " + step.Kind
		}
		if step.Op == "soviff" {
			args := make([]string, 0, len(step.Args)+1)
			for _, arg := range step.Args {
				args = append(args, os.Expand(arg, func(key string) string { return values[key] }))
			}
			args = append(args, "--json")
			command := exec.Command(os.Getenv("SOVIFF_CLI_COMMAND"), args...)
			command.Dir = s.cwd
			data, e := command.CombinedOutput()
			var reply struct {
				OK     bool            `json:"ok"`
				Result json.RawMessage `json:"result"`
			}
			if e != nil || json.Unmarshal(data, &reply) != nil || !reply.OK {
				status = "failed"
				turnErrMsg = fmt.Sprintf("soviff %s: %s (%v)", step.Args[0], data, e)
				break
			}
			var fields map[string]any
			if json.Unmarshal(reply.Result, &fields) == nil {
				for k, v := range fields {
					if value, ok := v.(string); ok {
						values[k] = value
					}
				}
			}
			continue
		}
		switch step.Op {
		case "sleep":
			ms := step.MS
			if ms <= 0 {
				ms = 20
			}
			select {
			case <-time.After(time.Duration(ms) * time.Millisecond):
			case <-interruptCh:
				status = "interrupted"
			}

		case "async_question":
			answer := make(chan string, 1)
			s.mu.Lock()
			s.answerCh = answer
			s.mu.Unlock()
			s.notify("item/completed", map[string]any{
				"threadId": tid, "turnId": turnID,
				"item": map[string]any{
					"id": fmt.Sprintf("%s-question-%d", turnID, i), "type": "agentMessage", "phase": "final_answer",
					"delivery": "async", "text": step.Text + "\n- " + strings.Join(step.Args, "\n- "),
					"questions": []any{map[string]any{"title": step.Text, "options": step.Args}},
				},
			})
			select {
			case input := <-answer:
				if input != "Question: "+step.Text+"\nAnswer: "+step.AfterAccept {
					status, turnErrMsg = "failed", "Unexpected answer: "+input
				}
			case <-interruptCh:
				status = "interrupted"
			case <-time.After(30 * time.Second):
				status, turnErrMsg = "failed", "No answer received"
			}
			s.mu.Lock()
			s.answerCh = nil
			s.mu.Unlock()
		case "wait_interrupt":
			ms := step.MS
			if ms <= 0 {
				ms = 5000
			}
			select {
			case <-interruptCh:
				status = "interrupted"
			case <-time.After(time.Duration(ms) * time.Millisecond):
			}

		case "reasoning_delta":
			if reasonItemID == "" {
				reasonItemID = fmt.Sprintf("%s-reason-%d", turnID, i)
				s.notify("item/started", map[string]any{
					"threadId": tid,
					"turnId":   turnID,
					"item":     map[string]any{"id": reasonItemID, "type": "reasoning", "content": []string{}},
				})
			}
			reasonBuf.WriteString(step.Text)
			s.notify("item/reasoning/textDelta", map[string]any{
				"threadId":     tid,
				"turnId":       turnID,
				"itemId":       reasonItemID,
				"delta":        step.Text,
				"contentIndex": 0,
			})

		case "text_delta":
			flushReason()
			if msgItemID == "" {
				msgItemID = fmt.Sprintf("%s-msg-%d", turnID, i)
				s.notify("item/started", map[string]any{
					"threadId": tid,
					"turnId":   turnID,
					"item":     map[string]any{"id": msgItemID, "type": "agentMessage", "text": ""},
				})
			}
			msgBuf.WriteString(step.Text)
			s.notify("item/agentMessage/delta", map[string]any{
				"threadId": tid,
				"turnId":   turnID,
				"itemId":   msgItemID,
				"delta":    step.Text,
			})

		case "echo_meta":
			flushReason()
			flushText()
			s.mu.Lock()
			resumed := s.resumed
			s.mu.Unlock()
			meta := fmt.Sprintf("mode=%s/%s effort=%s model=%s tier=%s resumed=%v turn=%d prompt=%s",
				approvalPolicy, sandboxType, effort, modelName, tier, resumed, turnIdx, prompt)
			id := fmt.Sprintf("%s-meta-%d", turnID, i)
			s.notify("item/started", map[string]any{
				"threadId": tid, "turnId": turnID,
				"item": map[string]any{"id": id, "type": "agentMessage", "text": ""},
			})
			s.notify("item/agentMessage/delta", map[string]any{
				"threadId": tid, "turnId": turnID, "itemId": id, "delta": meta,
			})
			s.notify("item/completed", map[string]any{
				"threadId": tid, "turnId": turnID,
				"item": map[string]any{"id": id, "type": "agentMessage", "text": meta},
			})

		case "command":
			flushReason()
			flushText()
			id := fmt.Sprintf("%s-cmd-%d", turnID, i)
			s.notify("item/started", map[string]any{
				"threadId": tid, "turnId": turnID,
				"item": map[string]any{"id": id, "type": "commandExecution", "command": step.Command, "status": "inProgress"},
			})
			if step.Output != "" {
				s.notify("item/commandExecution/outputDelta", map[string]any{
					"threadId": tid, "turnId": turnID, "itemId": id, "delta": step.Output,
				})
			}
			s.notify("item/completed", map[string]any{
				"threadId": tid, "turnId": turnID,
				"item": map[string]any{
					"id":               id,
					"type":             "commandExecution",
					"command":          step.Command,
					"aggregatedOutput": step.Output,
					"exitCode":         step.ExitCode,
					"status":           "completed",
				},
			})

		case "subagent":
			flushReason()
			flushText()
			s.notify("item/completed", map[string]any{"threadId": tid, "turnId": turnID, "item": map[string]any{"id": fmt.Sprintf("%s-agent-%d", turnID, i), "type": "collabAgentToolCall", "tool": "spawnAgent", "receiverThreadIds": []string{"reviewer"}, "prompt": step.Text, "agentsStates": map[string]any{"reviewer": map[string]string{"status": "completed", "message": "Tag metadata verified."}}}})
		case "file_change":
			flushReason()
			flushText()
			kind := step.Kind
			if kind == "" {
				kind = "update"
			}
			if step.Write && step.Path != "" {
				s.writeWorkspaceFile(step.Path, step.Content)
			}
			id := fmt.Sprintf("%s-fc-%d", turnID, i)
			s.notify("item/completed", map[string]any{
				"threadId": tid, "turnId": turnID,
				"item": map[string]any{
					"id":     id,
					"type":   "fileChange",
					"status": "completed",
					"changes": []map[string]any{
						{"path": step.Path, "kind": map[string]any{"type": kind}, "diff": ""},
					},
				},
			})

		case "plan":
			flushReason()
			flushText()
			s.notify("turn/plan/updated", map[string]any{
				"threadId":    tid,
				"turnId":      turnID,
				"explanation": step.Explanation,
				"plan":        step.Steps,
			})

		case "usage":
			outTok := step.OutputTok
			if outTok == 0 {
				outTok = 100
			}
			ctxTok := step.Context
			if ctxTok == 0 {
				ctxTok = step.Input + outTok
			}
			win := step.Window
			if win == 0 {
				win = 200000
			}
			s.notify("thread/tokenUsage/updated", map[string]any{
				"threadId": tid,
				"turnId":   turnID,
				"tokenUsage": map[string]any{
					"modelContextWindow": win,
					"total": map[string]any{
						"inputTokens":       step.Input,
						"outputTokens":      outTok,
						"cachedInputTokens": step.Cached,
						"totalTokens":       step.Input + outTok,
					},
					"last": map[string]any{
						"inputTokens":       step.Input,
						"outputTokens":      outTok,
						"cachedInputTokens": step.Cached,
						"totalTokens":       ctxTok,
					},
				},
			})

		case "question":
			flushReason()
			flushText()
			_, ok := s.serverRequest("item/tool/requestUserInput", map[string]any{"threadId": tid, "turnId": turnID, "questions": []any{map[string]any{"id": "choice", "question": step.Text, "options": []any{map[string]string{"label": "Yes"}, map[string]string{"label": "No"}}}}}, interruptCh)
			if !ok {
				status = "interrupted"
			}
		case "approval":
			flushReason()
			flushText()
			decision := "accept"
			s.mu.Lock()
			alreadyAllowed := s.sessionAllow
			s.mu.Unlock()
			needAsk := (approvalPolicy == "on-request" || approvalPolicy == "untrusted" || step.AlwaysAsk) && !alreadyAllowed
			itemID := fmt.Sprintf("%s-app-%d", turnID, i)
			if needAsk {
				var method string
				var params map[string]any
				if step.Kind == "file_change" {
					method = "item/fileChange/requestApproval"
					params = map[string]any{
						"threadId":  tid,
						"turnId":    turnID,
						"itemId":    itemID,
						"grantRoot": step.Path,
						"reason":    step.Reason,
					}
				} else {
					method = "item/commandExecution/requestApproval"
					params = map[string]any{
						"threadId": tid,
						"turnId":   turnID,
						"itemId":   itemID,
						"command":  step.Command,
						"cwd":      s.cwd,
						"reason":   step.Reason,
					}
				}
				rawResp, ok := s.serverRequest(method, params, interruptCh)
				if !ok {
					status = "interrupted"
					break
				}
				var dec struct {
					Decision string `json:"decision"`
				}
				_ = json.Unmarshal(rawResp, &dec)
				decision = dec.Decision
				if decision == "acceptForSession" {
					s.mu.Lock()
					s.sessionAllow = true
					s.mu.Unlock()
				}
			}
			accepted := decision == "accept" || decision == "acceptForSession"
			itemStatus := "completed"
			if !accepted {
				itemStatus = "declined"
			}
			if step.Kind == "file_change" {
				if accepted && step.Write && step.Path != "" {
					s.writeWorkspaceFile(step.Path, step.Content)
				}
				s.notify("item/completed", map[string]any{
					"threadId": tid, "turnId": turnID,
					"item": map[string]any{
						"id":     itemID,
						"type":   "fileChange",
						"status": itemStatus,
						"changes": []map[string]any{
							{"path": step.Path, "kind": map[string]any{"type": "update"}, "diff": ""},
						},
					},
				})
			} else {
				out := step.Output
				if !accepted {
					out = "Declined by user"
				}
				s.notify("item/completed", map[string]any{
					"threadId": tid, "turnId": turnID,
					"item": map[string]any{
						"id":               itemID,
						"type":             "commandExecution",
						"command":          step.Command,
						"aggregatedOutput": out,
						"status":           itemStatus,
					},
				})
			}
			follow := step.AfterAccept
			if !accepted {
				follow = step.AfterDecline
			}
			if follow != "" {
				fid := fmt.Sprintf("%s-follow-%d", turnID, i)
				s.notify("item/started", map[string]any{
					"threadId": tid, "turnId": turnID,
					"item": map[string]any{"id": fid, "type": "agentMessage", "text": ""},
				})
				s.notify("item/agentMessage/delta", map[string]any{
					"threadId": tid, "turnId": turnID, "itemId": fid, "delta": follow,
				})
				s.notify("item/completed", map[string]any{
					"threadId": tid, "turnId": turnID,
					"item": map[string]any{"id": fid, "type": "agentMessage", "text": follow},
				})
			}

		case "error":
			flushReason()
			flushText()
			s.notify("error", map[string]any{
				"threadId":  tid,
				"turnId":    turnID,
				"willRetry": false,
				"error": map[string]any{
					"message":        step.Message,
					"codexErrorInfo": step.Code,
				},
			})
			status = "failed"
			turnErrMsg = step.Message
		}
	}

	flushReason()
	flushText()

	turnObj := map[string]any{"id": turnID, "status": status}
	if turnErrMsg != "" {
		turnObj["error"] = map[string]any{"message": turnErrMsg}
	}
	s.notify("turn/completed", map[string]any{
		"threadId": tid,
		"turn":     turnObj,
	})
}

func (s *server) writeWorkspaceFile(relPath, content string) {
	s.mu.Lock()
	cwd := s.cwd
	s.mu.Unlock()
	if cwd == "" || filepath.IsAbs(relPath) || strings.Contains(relPath, "..") {
		return
	}
	full := filepath.Join(cwd, relPath)
	_ = os.MkdirAll(filepath.Dir(full), 0o755)
	_ = os.WriteFile(full, []byte(content), 0o644)
}
