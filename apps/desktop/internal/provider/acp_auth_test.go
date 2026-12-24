package provider

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/orchestrator"
)

func TestAntigravityACPAuthenticatesBeforeUsingSession(t *testing.T) {
	if method := os.Getenv("SOVIFF_TEST_ACP_AUTH_METHOD"); method != "" {
		serveAuthFixture(method)
		os.Exit(0)
	}
	for _, method := range []string{"oauth-business", "gemini-api-key", "agent-platform"} {
		t.Run(method, func(t *testing.T) {
			binary, err := os.Executable()
			if err != nil {
				t.Fatal(err)
			}
			cfg := SessionConfig{Binary: binary, Args: []string{"-test.run=^TestAntigravityACPAuthenticatesBeforeUsingSession$"}, Env: []string{"SOVIFF_TEST_ACP_AUTH_METHOD=" + method}, AuthMethod: method, Antigravity: true, Workspace: t.TempDir()}
			setup, err := InspectACP(context.Background(), cfg, "", nil, false)
			if err != nil || setup.NeedsLogin {
				t.Fatal(setup, err)
			}
			for _, id := range []string{"", "saved-session"} {
				cfg.RemoteID = id
				signedOut := cfg
				signedOut.AuthMethod = ""
				if _, err := (ACPAdapter{}).Open(context.Background(), signedOut, newRecordingSink()); !errors.Is(err, orchestrator.ErrAuthenticationRequired) {
					t.Fatalf("opening signed-out ACP session: %v", err)
				}
				session, err := (ACPAdapter{}).Open(context.Background(), cfg, newRecordingSink())
				if err != nil {
					t.Fatal(err)
				}
				session.Close()
			}
			cfg.RemoteID = "foreign-session"
			if _, err := (ACPAdapter{}).Open(context.Background(), cfg, newRecordingSink()); err == nil {
				t.Fatal("a missing session without history must fail")
			}
			cfg.LoadMessages = func() ([]json.RawMessage, error) {
				return []json.RawMessage{json.RawMessage(`{"user":"Question","assistant":"Answer"}`)}, nil
			}
			replayed, err := (ACPAdapter{}).Open(context.Background(), cfg, newRecordingSink())
			if err != nil {
				t.Fatal(err)
			}
			if !replayed.(*acpSession).replay {
				t.Fatal("a session from another app must be replayed")
			}
			replayed.Close()
			cfg.AuthMethod = "unavailable"
			if _, err := (ACPAdapter{}).Open(context.Background(), cfg, newRecordingSink()); err == nil || !strings.Contains(err.Error(), "does not advertise") {
				t.Fatal(err)
			}
		})
	}
}

func serveAuthFixture(method string) {
	scanner := bufio.NewScanner(os.Stdin)
	encoder := json.NewEncoder(os.Stdout)
	signedIn := false
	for scanner.Scan() {
		var req struct {
			ID     json.RawMessage
			Method string
			Params struct{ MethodID, SessionID string }
		}
		if json.Unmarshal(scanner.Bytes(), &req) != nil || req.ID == nil {
			continue
		}
		reply := map[string]any{"jsonrpc": "2.0", "id": req.ID}
		result := map[string]any{}
		switch req.Method {
		case "initialize":
			result["protocolVersion"] = 1
			result["agentCapabilities"] = map[string]any{"loadSession": true, "sessionCapabilities": map[string]any{"list": map[string]any{}}}
			result["authMethods"] = []map[string]string{{"id": method, "name": method}}
		case "authenticate":
			signedIn = req.Params.MethodID == method
		case "session/list", "session/load", "session/new":
			if !signedIn {
				reply["error"] = map[string]any{"code": -32000, "message": "Authentication required"}
				_ = encoder.Encode(reply)
				continue
			}
			if req.Method == "session/load" && req.Params.SessionID == "foreign-session" {
				reply["error"] = map[string]any{"code": -32603, "message": "Session not found"}
				_ = encoder.Encode(reply)
				continue
			}
			result["sessions"] = []any{}
			result["sessionId"] = "saved-session"
		}
		reply["result"] = result
		_ = encoder.Encode(reply)
	}
}
