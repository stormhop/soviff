package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

func parityCLI(name string, args []string) bool {
	switch name {
	case "codex":
		if len(args) > 0 && args[0] == "login" {
			fmt.Println("Logged in")
			return true
		}
	case "glab":
		os.Exit(1)
	case "gh":
		if len(args) > 0 && args[0] == "auth" {
			return true
		}
		repository := map[string]any{}
		for _, arg := range args {
			k, branch, ok := strings.Cut(arg, "=")
			if !ok || !strings.HasPrefix(k, "b") {
				continue
			}
			var nodes []any
			if branch == "pagination" || branch == "retry-checks" {
				number, conclusion := 42, "SUCCESS"
				if branch == "retry-checks" {
					number, conclusion = 43, "FAILURE"
				}
				check := map[string]string{"name": "Unit tests", "status": "COMPLETED", "conclusion": conclusion}
				contexts := map[string]any{"nodes": []any{check}}
				commit := map[string]any{"statusCheckRollup": map[string]any{"contexts": contexts}}
				nodes = []any{map[string]any{
					"number": number, "state": "OPEN", "headRefName": branch, "title": branch,
					"url":     fmt.Sprintf("https://github.com/example/atlas/pull/%d", number),
					"commits": map[string]any{"nodes": []any{map[string]any{"commit": commit}}},
				}}
			}
			repository[k] = map[string]any{"nodes": nodes}
		}
		if len(repository) > 0 {
			fmt.Print("HTTP/1.1 200 OK\r\n\r\n")
		}
		json.NewEncoder(os.Stdout).Encode(map[string]any{"data": map[string]any{"repository": repository}})
		return true
	case "claude":
		if len(args) > 0 && args[0] == "auth" {
			fmt.Println(`{"loggedIn":true}`)
			return true
		}
		lines := bufio.NewScanner(os.Stdin)
		for lines.Scan() {
			var req struct {
				Type      string
				RequestID string `json:"request_id"`
			}
			if json.Unmarshal(lines.Bytes(), &req) != nil {
				continue
			}
			if req.Type == "control_request" {
				model := map[string]any{"value": "opus", "supportsEffort": true, "supportedEffortLevels": []string{"low", "medium", "high"}}
				response := map[string]any{"request_id": req.RequestID, "subtype": "success", "response": map[string]any{"models": []any{model}}}
				json.NewEncoder(os.Stdout).Encode(map[string]any{"type": "control_response", "response": response})
			}
			if req.Type == "user" {
				fmt.Println(`{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"The checks are complete."}]}}`)
				fmt.Println(`{"type":"result","subtype":"success","result":"The checks are complete."}`)
			}
		}
		return true
	}
	return false
}
