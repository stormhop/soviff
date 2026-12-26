package mcpservers

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

const (
	checkLine   = 16 << 20
	checkPages  = 20
	mcpProtocol = "2025-06-18"
)

var (
	ErrSignIn = errors.New("This server asks for sign-in")
	errExited = errors.New("The server stopped before it answered")
)

type Check struct {
	OK     bool     `json:"ok"`
	SignIn bool     `json:"signIn,omitempty"`
	Error  string   `json:"error,omitempty"`
	Detail string   `json:"detail,omitempty"`
	Tools  []string `json:"tools"`
}

type message struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Message string `json:"message"`
	} `json:"error"`
}

type caller func(ctx context.Context, id int, method string, params any) (json.RawMessage, error)

func Test(ctx context.Context, server model.MCPServer, env []string) Check {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var tools []string
	var detail string
	var err error
	switch server.NormalizedTransport() {
	case "http":
		tools, err = checkHTTP(ctx, server)
	case "sse":
		err = checkSSE(ctx, server)
	default:
		tools, detail, err = checkCommand(ctx, server, env)
	}
	if tools == nil {
		tools = []string{}
	}
	if err != nil {
		text := err.Error()
		if ctx.Err() != nil {
			text = "The server did not answer in time"
		}
		return Check{SignIn: errors.Is(err, ErrSignIn), Error: text, Detail: detail, Tools: tools}
	}
	return Check{OK: true, Tools: tools}
}

func handshake(ctx context.Context, call caller, notify func(context.Context, string) error) ([]string, error) {
	if _, err := call(ctx, 1, "initialize", map[string]any{
		"protocolVersion": mcpProtocol, "capabilities": map[string]any{},
		"clientInfo": map[string]string{"name": "soviff", "version": "1"},
	}); err != nil {
		return nil, err
	}
	if err := notify(ctx, "notifications/initialized"); err != nil {
		return nil, err
	}
	names := []string{}
	cursor := ""
	for page := 0; page < checkPages; page++ {
		params := map[string]any{}
		if cursor != "" {
			params["cursor"] = cursor
		}
		data, err := call(ctx, page+2, "tools/list", params)
		if err != nil {
			return nil, err
		}
		var list struct {
			Tools []struct {
				Name string `json:"name"`
			} `json:"tools"`
			NextCursor string `json:"nextCursor"`
		}
		if json.Unmarshal(data, &list) != nil {
			return nil, errors.New("The server returned an invalid tool list")
		}
		for _, tool := range list.Tools {
			names = append(names, tool.Name)
		}
		if cursor = list.NextCursor; cursor == "" {
			break
		}
	}
	return names, nil
}

func request(id int, method string, params any) []byte {
	value := map[string]any{"jsonrpc": "2.0", "method": method}
	if id > 0 {
		value["id"], value["params"] = id, params
	}
	data, _ := json.Marshal(value)
	return data
}

func answer(raw []byte, id int) (json.RawMessage, bool, error) {
	var reply message
	if json.Unmarshal(raw, &reply) != nil || reply.Method != "" || string(reply.ID) != fmt.Sprint(id) {
		return nil, false, nil
	}
	if reply.Error != nil {
		return nil, true, errors.New(reply.Error.Message)
	}
	return reply.Result, true, nil
}

type tail struct {
	data []byte
}

func (t *tail) Write(p []byte) (int, error) {
	t.data = append(t.data, p...)
	if extra := len(t.data) - 2000; extra > 0 {
		t.data = t.data[extra:]
	}
	return len(p), nil
}

func checkCommand(ctx context.Context, server model.MCPServer, env []string) ([]string, string, error) {
	cmd, stop := provider.HelperCommand(ctx, server.Command, server.Args, env, server.Env)
	stderr := &tail{}
	cmd.Stderr = stderr
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, "", err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, "", err
	}
	if err := cmd.Start(); err != nil {
		return nil, err.Error(), errors.New("Could not start this command")
	}
	lines := make(chan []byte)
	quit := make(chan struct{})
	go func() {
		defer close(lines)
		scanner := bufio.NewScanner(stdout)
		scanner.Buffer(make([]byte, 64*1024), checkLine)
		for scanner.Scan() {
			select {
			case lines <- bytes.Clone(scanner.Bytes()):
			case <-quit:
				return
			}
		}
	}()
	call := func(ctx context.Context, id int, method string, params any) (json.RawMessage, error) {
		if _, err := stdin.Write(append(request(id, method, params), '\n')); err != nil {
			return nil, errExited
		}
		for {
			select {
			case line, ok := <-lines:
				if !ok {
					return nil, errExited
				}
				if result, matched, err := answer(line, id); matched {
					return result, err
				}
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
	}
	tools, err := handshake(ctx, call, func(_ context.Context, method string) error {
		_, err := stdin.Write(append(request(0, method, nil), '\n'))
		return err
	})
	close(quit)
	_ = stdin.Close()
	stop()
	_ = cmd.Wait()
	if err != nil {
		return nil, strings.TrimSpace(string(stderr.data)), err
	}
	return tools, "", nil
}

func open(ctx context.Context, server model.MCPServer, method string, body []byte, session string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, server.URL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	for key, value := range server.Headers {
		req.Header.Set(key, value)
	}
	req.Header.Set("Accept", "application/json, text/event-stream")
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/json")
	}
	if session != "" {
		req.Header.Set("Mcp-Session-Id", session)
		req.Header.Set("MCP-Protocol-Version", mcpProtocol)
	}
	client := &http.Client{CheckRedirect: func(next *http.Request, via []*http.Request) error {
		if len(via) > 5 || next.URL.Host != via[0].URL.Host {
			return http.ErrUseLastResponse
		}
		return nil
	}}
	res, err := client.Do(req)
	if err != nil {
		return nil, errors.New("Could not connect to this address")
	}
	if res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden {
		res.Body.Close()
		return nil, ErrSignIn
	}
	if res.StatusCode >= 300 {
		res.Body.Close()
		return nil, fmt.Errorf("The server returned HTTP %d", res.StatusCode)
	}
	return res, nil
}

func checkHTTP(ctx context.Context, server model.MCPServer) ([]string, error) {
	session := ""
	call := func(ctx context.Context, id int, method string, params any) (json.RawMessage, error) {
		res, err := open(ctx, server, http.MethodPost, request(id, method, params), session)
		if err != nil {
			return nil, err
		}
		defer res.Body.Close()
		if value := res.Header.Get("Mcp-Session-Id"); value != "" {
			session = value
		}
		invalid := errors.New("This address is not an MCP server")
		if !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
			data, err := io.ReadAll(io.LimitReader(res.Body, checkLine))
			if err != nil {
				return nil, err
			}
			result, matched, err := answer(data, id)
			if !matched {
				return nil, invalid
			}
			return result, err
		}
		scanner := bufio.NewScanner(res.Body)
		scanner.Buffer(make([]byte, 64*1024), checkLine)
		var event []byte
		for scanner.Scan() {
			line := scanner.Bytes()
			if data, ok := bytes.CutPrefix(line, []byte("data:")); ok {
				event = append(event, bytes.TrimPrefix(data, []byte(" "))...)
				continue
			}
			if len(line) == 0 && len(event) > 0 {
				if result, matched, err := answer(event, id); matched {
					return result, err
				}
				event = nil
			}
		}
		if result, matched, err := answer(event, id); matched {
			return result, err
		}
		return nil, invalid
	}
	tools, err := handshake(ctx, call, func(ctx context.Context, method string) error {
		res, err := open(ctx, server, http.MethodPost, request(0, method, nil), session)
		if err == nil {
			res.Body.Close()
		}
		return err
	})
	if session != "" {
		closing, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()
		if res, err := open(closing, server, http.MethodDelete, nil, session); err == nil {
			res.Body.Close()
		}
	}
	return tools, err
}

func checkSSE(ctx context.Context, server model.MCPServer) error {
	res, err := open(ctx, server, http.MethodGet, nil, "")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		return errors.New("This address is not an MCP server")
	}
	return nil
}
