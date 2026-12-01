package provider

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestPermissionMCPStdioHandshakeAndCall(t *testing.T) {
	const token = "permission-test-token"
	serverErr := make(chan string, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/permission" || r.Method != http.MethodPost || r.Header.Get("Authorization") != "Bearer "+token {
			serverErr <- "unexpected permission bridge request headers"
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		var request struct {
			ToolName  string         `json:"tool_name"`
			ToolInput map[string]any `json:"tool_input"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			serverErr <- err.Error()
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		if request.ToolName != "Bash" || request.ToolInput["command"] != "git status" {
			serverErr <- "unexpected permission bridge payload"
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		_, _ = io.WriteString(w, `{"behavior":"allow","updatedInput":{"command":"git status"}}`)
	}))
	defer server.Close()
	address := strings.TrimPrefix(server.URL, "http://")

	inputReader, inputWriter, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	outputReader, outputWriter, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	previousStdin, previousStdout := os.Stdin, os.Stdout
	os.Stdin, os.Stdout = inputReader, outputWriter
	t.Cleanup(func() {
		os.Stdin, os.Stdout = previousStdin, previousStdout
		_ = inputReader.Close()
		_ = inputWriter.Close()
		_ = outputReader.Close()
		_ = outputWriter.Close()
	})

	result := make(chan error, 1)
	go func() { result <- RunPermissionMCP(address, token) }()
	requests := []string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"approve","arguments":{"tool_name":"Bash","tool_input":{"command":"git status"}}}}`,
	}
	if _, err := io.WriteString(inputWriter, strings.Join(requests, "\n")+"\n"); err != nil {
		t.Fatal(err)
	}
	if err := inputWriter.Close(); err != nil {
		t.Fatal(err)
	}
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	_ = outputWriter.Close()
	os.Stdin, os.Stdout = previousStdin, previousStdout

	var responses []map[string]json.RawMessage
	scanner := bufio.NewScanner(outputReader)
	for scanner.Scan() {
		var response map[string]json.RawMessage
		if err := json.Unmarshal(scanner.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		responses = append(responses, response)
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if len(responses) != 3 {
		t.Fatalf("got %d stdio responses, want initialize, tools/list, and tools/call", len(responses))
	}
	var initialize struct {
		ProtocolVersion string `json:"protocolVersion"`
		ServerInfo      struct {
			Name string `json:"name"`
		} `json:"serverInfo"`
	}
	if err := json.Unmarshal(responses[0]["result"], &initialize); err != nil {
		t.Fatal(err)
	}
	if initialize.ProtocolVersion != "2024-11-05" || initialize.ServerInfo.Name != "hunklo-permission" {
		t.Fatalf("unexpected initialize response: %+v", initialize)
	}
	var listed struct {
		Tools []struct {
			Name string `json:"name"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(responses[1]["result"], &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Tools) != 1 || listed.Tools[0].Name != "approve" {
		t.Fatalf("unexpected tools/list response: %+v", listed)
	}
	var called struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	}
	if err := json.Unmarshal(responses[2]["result"], &called); err != nil {
		t.Fatal(err)
	}
	if len(called.Content) != 1 || called.Content[0].Type != "text" || !strings.Contains(called.Content[0].Text, `"behavior":"allow"`) {
		t.Fatalf("unexpected tools/call response: %+v", called)
	}
	select {
	case message := <-serverErr:
		t.Fatal(message)
	default:
	}
}
