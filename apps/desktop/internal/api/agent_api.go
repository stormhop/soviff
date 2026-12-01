package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

func rawMessage(v any) json.RawMessage { b, _ := json.Marshal(v); return b }

func (h *Harness) saveMessages(s *AgentSession, messages []json.RawMessage) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	s.Messages = append([]json.RawMessage{}, messages...)
	return h.persist(s)
}

func agentHTTP(ctx context.Context, p Provider, key string, body any) ([]byte, error) {
	b, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	if len(b) > 2*1024*1024 {
		return nil, errors.New("Conversation exceeds 2 MB. Start a new session")
	}
	endpoint := "/chat/completions"
	if p.Kind == "openai" {
		endpoint = "/responses"
	}
	if p.Kind == "anthropic" {
		endpoint = "/messages"
	}
	req, err := http.NewRequestWithContext(ctx, "POST", strings.TrimRight(p.BaseURL, "/")+endpoint, bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if p.Kind == "anthropic" {
		if key != "" {
			req.Header.Set("x-api-key", key)
		}
		req.Header.Set("anthropic-version", "2023-06-01")
	} else if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	client := &http.Client{Timeout: 5 * time.Minute, CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
		return errors.New("API redirects are disabled; set the final base URL in Providers")
	}}
	response, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	b, err = io.ReadAll(io.LimitReader(response.Body, 4*1024*1024+1))
	if err != nil {
		return nil, err
	}
	if len(b) > 4*1024*1024 {
		return nil, errors.New("API response exceeds 4 MB")
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		var detail struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		json.Unmarshal(b, &detail)
		message := detail.Error.Message
		if message == "" {
			message = http.StatusText(response.StatusCode)
		}
		message = safeProviderError(message, key)
		return nil, fmt.Errorf("%s returned HTTP %d: %.1000s", p.Name, response.StatusCode, message)
	}
	return b, nil
}

func (h *Harness) runAPI(ctx context.Context, s *AgentSession, p Provider, key, prompt string) error {
	const system = "You are a coding agent working in the user's local Git repository. Complete the user's task using the repository file tools. Before editing, read AGENTS.md at the root if present and applicable nested AGENTS.md files; follow their instructions. Preserve existing user changes. Do not add comments or docstrings to code. Never commit or push. Paths must be relative to the repository. You can list, read, edit and create files. You cannot execute commands or delete files; do not claim to have run tests. Use edit_file for existing files, write_file only for new files. Finish with a concise explanation of the changes and validation limits."
	h.mu.Lock()
	messages := append([]json.RawMessage{}, s.Messages...)
	h.mu.Unlock()
	anthropic := p.Kind == "anthropic"
	responses := p.Kind == "openai"
	if len(messages) == 0 && !anthropic && !responses {
		messages = append(messages, rawMessage(map[string]any{"role": "system", "content": system}))
	}
	messages = append(messages, rawMessage(map[string]any{"role": "user", "content": prompt}))
	if err := h.saveMessages(s, messages); err != nil {
		return err
	}
	for turn := 0; turn < 30; turn++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		h.event(s.ID, "activity", fmt.Sprintf("Waiting for %s · step %d", p.Name, turn+1))
		body := map[string]any{"model": p.Model, "messages": messages, "tools": agentTools(anthropic)}
		if responses {
			tools := agentTools(false)
			for i, tool := range tools {
				function := tool["function"].(map[string]any)
				function["type"] = "function"
				function["strict"] = false
				tools[i] = function
			}
			body = map[string]any{"model": p.Model, "instructions": system, "input": messages, "tools": tools, "store": false, "include": []string{"reasoning.encrypted_content"}}
		}
		if anthropic {
			body["system"] = system
			body["max_tokens"] = 8192
		}
		b, err := agentHTTP(ctx, p, key, body)
		if err != nil {
			return err
		}
		var calls []struct {
			id, name  string
			arguments json.RawMessage
		}
		if anthropic {
			var response struct {
				Content []struct {
					Type  string          `json:"type"`
					Text  string          `json:"text"`
					ID    string          `json:"id"`
					Name  string          `json:"name"`
					Input json.RawMessage `json:"input"`
				} `json:"content"`
				StopReason string `json:"stop_reason"`
			}
			if err := json.Unmarshal(b, &response); err != nil {
				return err
			}
			if response.StopReason == "max_tokens" {
				return errors.New("Model reached its output limit; retry with a smaller task")
			}
			if len(response.Content) == 0 {
				return errors.New("API returned no content")
			}
			var raw struct {
				Content json.RawMessage `json:"content"`
			}
			json.Unmarshal(b, &raw)
			messages = append(messages, rawMessage(map[string]any{"role": "assistant", "content": raw.Content}))
			for _, block := range response.Content {
				if block.Type == "text" && block.Text != "" {
					h.event(s.ID, "assistant", block.Text)
				}
				if block.Type == "tool_use" {
					calls = append(calls, struct {
						id, name  string
						arguments json.RawMessage
					}{block.ID, block.Name, block.Input})
				}
			}
		} else if responses {
			var response struct {
				Status string            `json:"status"`
				Output []json.RawMessage `json:"output"`
				Error  *struct {
					Message string `json:"message"`
				} `json:"error"`
			}
			if err := json.Unmarshal(b, &response); err != nil {
				return err
			}
			if response.Error != nil {
				return errors.New(strings.ReplaceAll(response.Error.Message, key, "[redacted]"))
			}
			if response.Status != "completed" {
				return fmt.Errorf("OpenAI response %s; retry with a smaller task", response.Status)
			}
			if len(response.Output) == 0 {
				return errors.New("OpenAI returned no output")
			}
			for _, raw := range response.Output {
				var item struct {
					Type      string `json:"type"`
					CallID    string `json:"call_id"`
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
					Content   []struct {
						Type    string `json:"type"`
						Text    string `json:"text"`
						Refusal string `json:"refusal"`
					} `json:"content"`
				}
				if err := json.Unmarshal(raw, &item); err != nil {
					return err
				}
				messages = append(messages, raw)
				if item.Type == "function_call" {
					calls = append(calls, struct {
						id, name  string
						arguments json.RawMessage
					}{item.CallID, item.Name, json.RawMessage(item.Arguments)})
				}
				for _, c := range item.Content {
					if c.Type == "output_text" && c.Text != "" {
						h.event(s.ID, "assistant", c.Text)
					}
					if c.Type == "refusal" {
						return errors.New(c.Refusal)
					}
				}
			}
		} else {
			var response struct {
				Choices []struct {
					Message      json.RawMessage `json:"message"`
					FinishReason string          `json:"finish_reason"`
				} `json:"choices"`
			}
			if err := json.Unmarshal(b, &response); err != nil {
				return err
			}
			if len(response.Choices) == 0 {
				return errors.New("API returned no choices")
			}
			if response.Choices[0].FinishReason == "length" {
				return errors.New("Model reached its output limit; retry with a smaller task")
			}
			var message struct {
				Content   string `json:"content"`
				Refusal   string `json:"refusal"`
				ToolCalls []struct {
					ID       string `json:"id"`
					Function struct {
						Name      string `json:"name"`
						Arguments string `json:"arguments"`
					} `json:"function"`
				} `json:"tool_calls"`
			}
			if err := json.Unmarshal(response.Choices[0].Message, &message); err != nil {
				return err
			}
			if message.Refusal != "" {
				return errors.New(message.Refusal)
			}
			messages = append(messages, response.Choices[0].Message)
			if message.Content != "" {
				h.event(s.ID, "assistant", message.Content)
			}
			for _, c := range message.ToolCalls {
				calls = append(calls, struct {
					id, name  string
					arguments json.RawMessage
				}{c.ID, c.Function.Name, json.RawMessage(c.Function.Arguments)})
			}
		}
		results := []map[string]any{}
		for _, call := range calls {
			var arguments struct {
				Path string `json:"path"`
			}
			json.Unmarshal(call.arguments, &arguments)
			output := ""
			toolErr := ctx.Err()
			if toolErr == nil {
				output, toolErr = agentTool(sessionWorkspace(s), call.name, call.arguments)
			}
			if toolErr == nil && (call.name == "edit_file" || call.name == "write_file") {
				path := canonicalEventPath(sessionWorkspace(s), arguments.Path)
				if path != "" {
					h.eventWithPath(s.ID, "tool", call.name+" "+path, path)
				} else {
					h.event(s.ID, "tool", call.name)
				}
			} else if call.name == "edit_file" || call.name == "write_file" {
				h.event(s.ID, "tool", call.name)
			} else {
				h.event(s.ID, "tool", call.name+" "+arguments.Path)
			}
			if toolErr != nil {
				output = "Error: " + toolErr.Error()
				h.event(s.ID, "activity", output)
			}
			if anthropic {
				results = append(results, map[string]any{"type": "tool_result", "tool_use_id": call.id, "content": output, "is_error": toolErr != nil})
			} else if responses {
				messages = append(messages, rawMessage(map[string]any{"type": "function_call_output", "call_id": call.id, "output": output}))
			} else {
				messages = append(messages, rawMessage(map[string]any{"role": "tool", "tool_call_id": call.id, "content": output}))
			}
		}
		if len(results) > 0 {
			messages = append(messages, rawMessage(map[string]any{"role": "user", "content": results}))
		}
		if err := h.saveMessages(s, messages); err != nil {
			return err
		}
		if len(calls) == 0 {
			return nil
		}
	}
	return errors.New("Reached the 30-step limit. Review the changes and continue the session if needed")
}
