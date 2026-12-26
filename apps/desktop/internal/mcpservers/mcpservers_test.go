package mcpservers

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestMain(m *testing.M) {
	switch os.Getenv("SOVIFF_TEST_MCP") {
	case "serve":
		scanner := bufio.NewScanner(os.Stdin)
		for scanner.Scan() {
			if reply := toolReply(scanner.Bytes(), os.Getenv("TOKEN")); reply != nil {
				fmt.Println("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\"}")
				fmt.Println(string(reply))
			}
		}
		os.Exit(0)
	case "fail":
		fmt.Fprintln(os.Stderr, "missing credentials file")
		os.Exit(3)
	}
	os.Exit(m.Run())
}

func toolReply(raw []byte, suffix string) []byte {
	var req struct {
		ID     *int   `json:"id"`
		Method string `json:"method"`
		Params struct {
			Cursor string `json:"cursor"`
		} `json:"params"`
	}
	if json.Unmarshal(raw, &req) != nil || req.ID == nil {
		return nil
	}
	result := map[string]any{"protocolVersion": mcpProtocol}
	if req.Method == "tools/list" {
		result = map[string]any{"tools": []map[string]string{{"name": "read" + suffix}}, "nextCursor": "more"}
		if req.Params.Cursor == "more" {
			result = map[string]any{"tools": []map[string]string{{"name": "write"}}}
		}
	}
	data, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": *req.ID, "result": result})
	return data
}

func write(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestDiscoverReadsEveryAgentAndMergesCopies(t *testing.T) {
	home, project := t.TempDir(), t.TempDir()
	quoted, _ := json.Marshal(project)
	write(t, filepath.Join(home, ".codex", "config.toml"), `model = "x"
[mcp_servers.docs]
command = "npx"
args = ["-y", "docs"]
env_vars = ["DOCS_KEY"]
[mcp_servers.docs.env]
MODE = "fast"
[mcp_servers.remote]
url = "https://mcp.example.com"
bearer_token_env_var = "REMOTE_TOKEN"
enabled = false
[mcp_servers.local]
command = "./run"
cwd = "/srv/tool"
`)
	write(t, filepath.Join(home, ".claude.json"), `{"mcpServers":{"kurlo":{"type":"stdio","command":"kurlo","args":["mcp"]},"feed":{"type":"sse","url":"https://feed.example.com/sse"}},
"projects":{`+string(quoted)+`:{"mcpServers":{"board":{"command":"board"}}}}}`)
	write(t, filepath.Join(home, ".cursor", "mcp.json"), `{"mcpServers":{"kurlo":{"command":"kurlo","args":["mcp"]},"git hub":{"url":"https://api.example.com/mcp","headers":{"Authorization":"Bearer ${env:GH_TOKEN}"}}}}`)
	write(t, filepath.Join(home, ".gemini", "config", "mcp_config.json"), "")
	write(t, filepath.Join(project, ".mcp.json"), `{"mcpServers":{"db":{"command":"${DB_BIN:-psql}"}}}`)
	write(t, filepath.Join(project, ".vscode", "mcp.json"), `{
  // servers
  "servers": {"ask": {"command": "ask", "args": ["${input:key}", "https://x"],},},
}`)
	write(t, filepath.Join(project, ".cursor", "mcp.json"), `{broken`)

	found, failures := Discover(Sources(home, []string{filepath.Join(home, ".codex"), filepath.Join(home, ".codex")}, nil, []Project{{Name: "demo", Path: project}}))
	if len(failures) != 1 || failures[0].Source.Agent != "Cursor" || failures[0].Source.Project != "demo" {
		t.Fatalf("failures = %+v", failures)
	}
	byName := map[string]Found{}
	for _, item := range found {
		if _, duplicate := byName[item.Server.Name]; duplicate {
			t.Fatalf("duplicate %s", item.Server.Name)
		}
		byName[item.Server.Name] = item
	}
	if len(byName) != 9 {
		t.Fatalf("servers = %v", len(byName))
	}
	kurlo := byName["kurlo"]
	if len(kurlo.Sources) != 2 || kurlo.Sources[0].Agent != "Claude Code" || kurlo.Sources[1].Agent != "Cursor" {
		t.Fatalf("kurlo sources = %+v", kurlo.Sources)
	}
	docs := byName["docs"].Server
	if docs.Env["DOCS_KEY"] != "${DOCS_KEY}" || docs.Env["MODE"] != "fast" || !slices.Equal(docs.Args, []string{"-y", "docs"}) {
		t.Fatalf("docs = %+v", docs)
	}
	remote := byName["remote"].Server
	if remote.Transport != "http" || remote.Enabled || remote.Headers["Authorization"] != "Bearer ${REMOTE_TOKEN}" {
		t.Fatalf("remote = %+v", remote)
	}
	if byName["feed"].Server.Transport != "sse" || byName["git-hub"].Server.Headers["Authorization"] != "Bearer ${GH_TOKEN}" {
		t.Fatalf("remote servers = %+v %+v", byName["feed"], byName["git-hub"])
	}
	if byName["board"].Sources[0].Project != "demo" || byName["db"].Sources[0].Project != "demo" {
		t.Fatal("project servers lost their project")
	}
	if byName["local"].Problem == "" || byName["ask"].Problem == "" || byName["db"].Problem != "" {
		t.Fatalf("problems = %q %q %q", byName["local"].Problem, byName["ask"].Problem, byName["db"].Problem)
	}
	masked, _ := json.Marshal(Redact(docs))
	if strings.Contains(string(masked), "fast") || docs.Env["MODE"] != "fast" {
		t.Fatalf("redacted = %s", masked)
	}
}

func TestExpandFillsVariables(t *testing.T) {
	server := model.MCPServer{Command: "${BIN:-npx}", Args: []string{"$HOME", "${KEY}"}, Env: map[string]string{"A": "${MISSING}", "B": "${input:x}"}, Headers: map[string]string{"Authorization": "Bearer ${KEY}"}}
	got := Expand(server, func(name string) string { return map[string]string{"KEY": "secret"}[name] })
	if got.Command != "npx" || got.Args[0] != "$HOME" || got.Args[1] != "secret" || got.Env["A"] != "" || got.Env["B"] != "${input:x}" || got.Headers["Authorization"] != "Bearer secret" {
		t.Fatalf("expanded = %+v", got)
	}
	if server.Args[1] != "${KEY}" {
		t.Fatal("the saved server changed")
	}
}

func TestCheckCommandServer(t *testing.T) {
	server := model.MCPServer{Name: "x", Command: os.Args[0], Env: map[string]string{"SOVIFF_TEST_MCP": "serve", "TOKEN": "-docs"}}
	got := Test(context.Background(), server, os.Environ())
	if !got.OK || !slices.Equal(got.Tools, []string{"read-docs", "write"}) {
		t.Fatalf("check = %+v", got)
	}
	server.Env["SOVIFF_TEST_MCP"] = "fail"
	got = Test(context.Background(), server, os.Environ())
	if got.OK || got.Error != errExited.Error() || !strings.Contains(got.Detail, "missing credentials") {
		t.Fatalf("failed check = %+v", got)
	}
	server.Command = "soviff-no-such-command"
	if got = Test(context.Background(), server, os.Environ()); got.OK || got.Error != "Could not start this command" {
		t.Fatalf("missing command = %+v", got)
	}
}

func TestCheckHTTPServer(t *testing.T) {
	for _, stream := range []bool{false, true} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer good" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			body, _ := io.ReadAll(r.Body)
			if !strings.Contains(string(body), "initialize\"") && r.Header.Get("Mcp-Session-Id") != "s1" {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			w.Header().Set("Mcp-Session-Id", "s1")
			reply := toolReply(body, "")
			if reply == nil {
				w.WriteHeader(http.StatusAccepted)
				return
			}
			if stream {
				w.Header().Set("Content-Type", "text/event-stream")
				fmt.Fprintf(w, ": ping\n\nevent: message\ndata: %s\n\n", reply)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(reply)
		}))
		config := model.MCPServer{URL: server.URL, Transport: "http", Headers: map[string]string{"Authorization": "Bearer good"}}
		if got := Test(context.Background(), config, nil); !got.OK || !slices.Equal(got.Tools, []string{"read", "write"}) {
			t.Fatalf("stream %v: %+v", stream, got)
		}
		config.Headers = nil
		if got := Test(context.Background(), config, nil); got.OK || !got.SignIn {
			t.Fatalf("sign-in: %+v", got)
		}
		server.Close()
	}
}
