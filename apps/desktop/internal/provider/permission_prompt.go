package provider

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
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
		if request.ToolName == "AskUserQuestion" {
			var data struct {
				Questions []struct {
					Question string
					Options  []struct{ Label string }
				}
			}
			if json.Unmarshal(request.ToolInput, &data) != nil || len(data.Questions) == 0 {
				http.Error(w, "Invalid agent question", 400)
				return
			}
			answers := map[string]string{}
			for _, q := range data.Questions {
				id := NewID()
				reply := make(chan Decision, 1)
				session.mu.Lock()
				turn := session.turnID
				if turn == "" || session.sink == nil {
					session.mu.Unlock()
					http.Error(w, "No active turn", 409)
					return
				}
				if session.approvals == nil {
					session.approvals = map[string]chan Decision{}
				}
				session.approvals[id] = reply
				session.mu.Unlock()
				options := []string{}
				for _, o := range q.Options {
					options = append(options, o.Label)
				}
				session.sink.ApprovalRequested(model.Approval{ID: id, ThreadID: session.cfg.ThreadID, TurnID: turn, Kind: "question", Summary: q.Question, Options: options, Status: "pending"})
				select {
				case d := <-reply:
					answer, ok := strings.CutPrefix(d.Action, "answer:")
					if !ok {
						_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "deny", "message": "Question skipped"})
						return
					}
					answers[q.Question] = answer
				case <-r.Context().Done():
					session.mu.Lock()
					delete(session.approvals, id)
					session.mu.Unlock()
					return
				}
			}
			input["answers"] = answers
			_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "allow", "updatedInput": input})
			return
		}
		target := permissionTarget(session.cfg.Workspace, request.ToolName, input)
		id := NewID()
		decision := make(chan Decision, 1)
		session.mu.Lock()
		turnID := session.turnID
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
			approval := model.Approval{
				ID:       id,
				ThreadID: session.cfg.ThreadID,
				TurnID:   turnID,
				ItemID:   NewID(),
				Kind:     "tool_permission",
				Tool:     request.ToolName,
				Summary:  "Claude Code requests permission to use " + request.ToolName,
				Command:  target,
				Options:  []string{"allow", "deny", "always"},
				Status:   "pending",
			}
			if _, fileTool := input["file_path"].(string); fileTool {
				approval.Paths = []string{target}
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
			payload := map[string]any{"behavior": "deny", "message": "Permission denied"}
			if result.Action == "allow" || result.Action == "always" {
				payload = map[string]any{"behavior": "allow", "updatedInput": input}
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(payload)
		case <-r.Context().Done():
		case <-time.After(10 * time.Minute):
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"behavior": "deny", "message": "Permission request timed out"})
		}
	})
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 2 * time.Second}
	prompt := &permissionPromptServer{address: listener.Addr().String(), token: token, server: server}
	go func() { _ = server.Serve(listener) }()
	return prompt, nil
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
