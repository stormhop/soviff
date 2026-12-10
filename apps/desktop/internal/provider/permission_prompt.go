package provider

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

type permissionPromptServer struct {
	address string
	token   string
	server  *http.Server
}

type claudePermission struct {
	tool   string
	target string
}

func startPermissionPrompt(session *claudeSession) (*permissionPromptServer, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	var tokenBytes [32]byte
	if _, err := rand.Read(tokenBytes[:]); err != nil {
		_ = listener.Close()
		return nil, err
	}
	token := hex.EncodeToString(tokenBytes[:])
	mux := http.NewServeMux()
	mux.HandleFunc("POST /permission", func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")), []byte(token)) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		var request struct {
			ToolName  string          `json:"tool_name"`
			ToolInput json.RawMessage `json:"tool_input"`
		}
		if json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&request) != nil || request.ToolName == "" {
			http.Error(w, "invalid permission request", http.StatusBadRequest)
			return
		}
		var input map[string]any
		_ = json.Unmarshal(request.ToolInput, &input)
		if input == nil {
			input = map[string]any{}
		}
		w.Header().Set("Content-Type", "application/json")

		if request.ToolName == "AskUserQuestion" {
			handleClaudeQuestion(w, r, session, request.ToolInput, input)
			return
		}

		if request.ToolName == "ExitPlanMode" {
			handleClaudePlanReview(w, r, session, input)
			return
		}

		target := permissionTarget(session.cfg.Workspace, request.ToolName, input)
		id := NewID()
		decision := make(chan Decision, 1)
		session.procMu.Lock()
		agent := session.agentForPermission(request.ToolName, target)
		agentName, agentItem, agentTool := "", "", ""
		if agent != nil {
			agentName, agentItem, agentTool = agent.payload.Name, agent.item.ID, agent.toolUseID
			session.setAgentNeedsYou(agentTool, true)
		}
		session.procMu.Unlock()
		if agentTool != "" {
			defer func() {
				session.procMu.Lock()
				session.setAgentNeedsYou(agentTool, false)
				session.procMu.Unlock()
			}()
		}
		approvalTurn := session.ensureApprovalTurn(claudeBackgroundAskNote)
		session.mu.Lock()
		turnID := session.turnID
		if turnID == "" {
			turnID = approvalTurn
		}
		if turnID == "" {
			session.mu.Unlock()
			http.Error(w, "no active turn", http.StatusConflict)
			return
		}
		if session.prompted != nil {
			session.prompted[claudePermission{request.ToolName, target}]++
		}
		if session.approvals == nil {
			session.approvals = map[string]chan Decision{}
		}
		session.approvals[id] = decision
		session.mu.Unlock()
		if session.sink != nil {
			desc, _ := input["description"].(string)
			approval := model.Approval{
				ID:          id,
				ThreadID:    session.cfg.ThreadID,
				TurnID:      turnID,
				ItemID:      NewID(),
				Kind:        "tool_permission",
				Agent:       agentName,
				AgentItemID: agentItem,
				Tool:        request.ToolName,
				DisplayName: request.ToolName,
				Description: desc,
				Summary:     "Allow " + request.ToolName + "?",
				Command:     target,
				Options:     []string{"allow", "deny", "always"},
				StructuredOptions: []model.ApprovalOption{
					{ID: "allow", Label: "Allow", Intent: "allow_once"},
					{ID: "always", Label: "Always allow", Intent: "allow_always"},
					{ID: "deny", Label: "Deny", Intent: "reject_once"},
				},
				Status: "pending",
			}
			for _, key := range []string{"file_path", "path", "notebook_path"} {
				if rawPath, ok := input[key].(string); ok && rawPath != "" {
					approval.Paths = []string{target}
					approval.BlockedPath = rawPath
					break
				}
			}
			session.sink.ApprovalRequested(approval)
		} else {
			decision <- Decision{Action: "deny"}
		}
		defer func() {
			session.mu.Lock()
			delete(session.approvals, id)
			session.mu.Unlock()
		}()
		select {
		case result := <-decision:
			payload := map[string]any{"behavior": "deny", "message": denyMessage(result.Feedback, "Permission denied")}
			if result.Action == "allow" || result.Action == "always" {
				payload = map[string]any{"behavior": "allow", "updatedInput": input}
			}
			_ = json.NewEncoder(w).Encode(payload)
		case <-r.Context().Done():
			if session.sink != nil {
				session.sink.ApprovalResolved(id, "cancelled")
			}
		case <-time.After(10 * time.Minute):
			if session.sink != nil {
				session.sink.ApprovalResolved(id, "cancelled")
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "deny", "message": "Permission request timed out"})
		}
	})
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 2 * time.Second}
	prompt := &permissionPromptServer{address: listener.Addr().String(), token: token, server: server}
	go func() { _ = server.Serve(listener) }()
	return prompt, nil
}

func handleClaudeQuestion(w http.ResponseWriter, r *http.Request, session *claudeSession, rawInput json.RawMessage, input map[string]any) {
	var data struct {
		Questions []struct {
			Header      string `json:"header"`
			Question    string `json:"question"`
			MultiSelect bool   `json:"multiSelect"`
			Options     []struct {
				Label       string `json:"label"`
				Description string `json:"description"`
				Preview     string `json:"preview"`
			} `json:"options"`
		} `json:"questions"`
	}
	if json.Unmarshal(rawInput, &data) != nil || len(data.Questions) == 0 {
		http.Error(w, "Invalid agent question", http.StatusBadRequest)
		return
	}
	id := NewID()
	reply := make(chan Decision, 1)
	approvalTurn := session.ensureApprovalTurn(claudeBackgroundAskNote)
	session.mu.Lock()
	turn := session.turnID
	if turn == "" {
		turn = approvalTurn
	}
	if turn == "" || session.sink == nil {
		session.mu.Unlock()
		http.Error(w, "No active turn", http.StatusConflict)
		return
	}
	if session.approvals == nil {
		session.approvals = map[string]chan Decision{}
	}
	session.approvals[id] = reply
	session.mu.Unlock()
	defer func() {
		session.mu.Lock()
		delete(session.approvals, id)
		session.mu.Unlock()
	}()

	questions := make([]model.StructuredQuestion, 0, len(data.Questions))
	flatOptions := []string{}
	for idx, q := range data.Questions {
		qid := fmt.Sprintf("q-%d", idx)
		opts := make([]model.ApprovalOption, 0, len(q.Options))
		for oi, o := range q.Options {
			opts = append(opts, model.ApprovalOption{
				ID:          fmt.Sprintf("%s-opt-%d", qid, oi),
				Label:       o.Label,
				Description: o.Description,
				Preview:     o.Preview,
			})
			if idx == 0 {
				flatOptions = append(flatOptions, o.Label)
			}
		}
		questions = append(questions, model.StructuredQuestion{
			ID:          qid,
			Header:      q.Header,
			Question:    q.Question,
			MultiSelect: q.MultiSelect,
			Options:     opts,
			FreeText:    true,
			Placeholder: "Type your answer",
		})
	}
	summary := data.Questions[0].Question
	if len(data.Questions) > 1 {
		summary = fmt.Sprintf("%s (+%d more)", summary, len(data.Questions)-1)
	}
	session.sink.ApprovalRequested(model.Approval{
		ID:         id,
		ThreadID:   session.cfg.ThreadID,
		TurnID:     turn,
		Kind:       "question",
		Tool:       "AskUserQuestion",
		PersonOnly: true,
		Summary:    summary,
		Options:    flatOptions,
		Questions:  questions,
		Status:     "pending",
	})
	select {
	case d := <-reply:
		if d.Action == "deny" || d.Action == "cancelled" {
			_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "deny", "message": denyMessage(d.Feedback, "Question skipped")})
			return
		}
		answers := map[string]string{}
		if len(d.Answers) > 0 {
			byID := map[string]model.QuestionAnswer{}
			for _, ans := range d.Answers {
				byID[ans.QuestionID] = ans
			}
			for idx, q := range questions {
				ans, ok := byID[q.ID]
				if !ok {
					continue
				}
				var parts []string
				for _, oid := range ans.OptionIDs {
					for _, opt := range q.Options {
						if opt.ID == oid || opt.Label == oid {
							parts = append(parts, opt.Label)
							break
						}
					}
				}
				if strings.TrimSpace(ans.Other) != "" {
					parts = append(parts, strings.TrimSpace(ans.Other))
				}
				if len(parts) > 0 {
					answers[data.Questions[idx].Question] = strings.Join(parts, ", ")
				}
			}
		} else if answer, ok := strings.CutPrefix(d.Action, "answer:"); ok {
			answers[data.Questions[0].Question] = answer
		} else {
			_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "deny", "message": "Question skipped"})
			return
		}
		input["answers"] = answers
		_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "allow", "updatedInput": input})
	case <-r.Context().Done():
		session.sink.ApprovalResolved(id, "cancelled")
	case <-time.After(10 * time.Minute):
		session.sink.ApprovalResolved(id, "cancelled")
		_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "deny", "message": "Question timed out"})
	}
}

func handleClaudePlanReview(w http.ResponseWriter, r *http.Request, session *claudeSession, input map[string]any) {
	id := NewID()
	reply := make(chan Decision, 1)
	approvalTurn := session.ensureApprovalTurn(claudeBackgroundAskNote)
	session.mu.Lock()
	turn := session.turnID
	if turn == "" {
		turn = approvalTurn
	}
	if turn == "" || session.sink == nil {
		session.mu.Unlock()
		http.Error(w, "No active turn", http.StatusConflict)
		return
	}
	if session.approvals == nil {
		session.approvals = map[string]chan Decision{}
	}
	session.approvals[id] = reply
	session.mu.Unlock()
	defer func() {
		session.mu.Lock()
		delete(session.approvals, id)
		session.mu.Unlock()
	}()
	planText, _ := input["plan"].(string)
	planFile, _ := input["planFilePath"].(string)
	if planFile == "" {
		planFile, _ = input["plan_file_path"].(string)
	}
	session.sink.ApprovalRequested(model.Approval{
		ID:         id,
		ThreadID:   session.cfg.ThreadID,
		TurnID:     turn,
		ItemID:     NewID(),
		Kind:       "plan",
		Tool:       "ExitPlanMode",
		PersonOnly: true,
		Summary:    "Review proposed plan",
		Subject:    &model.ApprovalSubject{Kind: "plan", Text: planText, FilePath: planFile},
		Options:    []string{"allow", "deny"},
		StructuredOptions: []model.ApprovalOption{
			{ID: "allow", Label: "Approve & implement", Intent: "allow_once"},
			{ID: "deny", Label: "Refine plan", Intent: "reject_once"},
		},
		Status: "pending",
	})
	select {
	case d := <-reply:
		if d.Action == "allow" || d.Action == "always" {
			_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "allow", "updatedInput": input})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "deny", "message": denyMessage(d.Feedback, "Plan rejected — user wants to refine the plan")})
	case <-r.Context().Done():
		session.sink.ApprovalResolved(id, "cancelled")
	case <-time.After(10 * time.Minute):
		session.sink.ApprovalResolved(id, "cancelled")
		_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "deny", "message": "Plan review timed out"})
	}
}

func denyMessage(feedback, fallback string) string {
	if strings.TrimSpace(feedback) != "" {
		return strings.TrimSpace(feedback)
	}
	return fallback
}

func (s *permissionPromptServer) Close() error {
	if s == nil || s.server == nil {
		return nil
	}
	err := s.server.Close()
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func permissionTarget(workspace, tool string, input map[string]any) string {
	if tool == "Bash" {
		if value, ok := input["command"].(string); ok {
			return value
		}
	}
	for _, key := range []string{"file_path", "path", "notebook_path"} {
		if value, ok := input[key].(string); ok {
			if path := CanonicalWorkspacePath(workspace, value); path != "" {
				return path
			}
			return value
		}
	}
	encoded, _ := json.Marshal(input)
	return string(encoded)
}
