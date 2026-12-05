package provider

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"time"
)

type permissionMCPRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  struct {
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	} `json:"params"`
}

func RunPermissionMCP(address, token string) error {
	if address == "" || token == "" {
		return errors.New("permission MCP requires an address and token")
	}
	client := &http.Client{Timeout: 15 * time.Minute}
	client.Transport = &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return net.DialTimeout("tcp", address, 3*time.Second)
	}}
	scanner := bufio.NewScanner(io.LimitReader(os.Stdin, 16<<20))
	scanner.Buffer(make([]byte, 64*1024), 2<<20)
	for scanner.Scan() {
		line := append([]byte(nil), scanner.Bytes()...)
		var req permissionMCPRequest
		if json.Unmarshal(line, &req) != nil || len(req.ID) == 0 || string(bytes.TrimSpace(req.ID)) == "null" {
			continue
		}
		var result any
		switch req.Method {
		case "initialize":
			result = map[string]any{"protocolVersion": "2024-11-05", "capabilities": map[string]any{"tools": map[string]any{}}, "serverInfo": map[string]string{"name": "hunklo-permission", "version": "1.0"}}
		case "ping":
			result = map[string]any{}
		case "tools/list":
			result = map[string]any{"tools": []any{map[string]any{"name": "approve", "description": "Request a Hunklo permission decision", "inputSchema": map[string]any{"type": "object", "properties": map[string]any{"tool_name": map[string]string{"type": "string"}, "tool_input": map[string]any{"type": "object"}}, "required": []string{"tool_name", "tool_input"}}}}}
		case "tools/call":
			if req.Params.Name != "approve" {
				if err := writePermissionMCPError(req.ID, -32601, "unknown tool"); err != nil {
					return err
				}
				continue
			}
			httpReq, err := http.NewRequest(http.MethodPost, "http://permission/permission", bytes.NewReader(req.Params.Arguments))
			if err != nil {
				if wErr := writePermissionMCPError(req.ID, -32603, err.Error()); wErr != nil {
					return wErr
				}
				continue
			}
			httpReq.Header.Set("Authorization", "Bearer "+token)
			httpReq.Header.Set("Content-Type", "application/json")
			resp, err := client.Do(httpReq)
			if err != nil {
				denied, _ := json.Marshal(map[string]any{"behavior": "deny", "message": "Permission bridge unavailable: " + err.Error()})
				result = map[string]any{"content": []any{map[string]string{"type": "text", "text": string(denied)}}}
				break
			}
			data, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
			_ = resp.Body.Close()
			if readErr != nil {
				denied, _ := json.Marshal(map[string]any{"behavior": "deny", "message": "Permission response unreadable"})
				result = map[string]any{"content": []any{map[string]string{"type": "text", "text": string(denied)}}}
				break
			}
			if resp.StatusCode != http.StatusOK {
				msg := strings.TrimSpace(string(data))
				if msg == "" {
					msg = fmt.Sprintf("permission request failed with status %d", resp.StatusCode)
				}
				denied, _ := json.Marshal(map[string]any{"behavior": "deny", "message": msg})
				result = map[string]any{"content": []any{map[string]string{"type": "text", "text": string(denied)}}}
				break
			}
			result = map[string]any{"content": []any{map[string]string{"type": "text", "text": string(data)}}}
		default:
			if err := writePermissionMCPError(req.ID, -32601, "unsupported MCP request"); err != nil {
				return err
			}
			continue
		}
		response, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": req.ID, "result": result})
		if err != nil {
			return err
		}
		if _, err := fmt.Println(string(response)); err != nil {
			return err
		}
	}
	return scanner.Err()
}

func writePermissionMCPError(id json.RawMessage, code int, message string) error {
	response, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": id, "error": map[string]any{"code": code, "message": message}})
	if err != nil {
		return err
	}
	_, err = fmt.Println(strings.TrimSpace(string(response)))
	return err
}
