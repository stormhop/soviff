package provider

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestACPPromptCarriesImagesAndInstructionsOnce(t *testing.T) {
	if log := os.Getenv("SOVIFF_TEST_ACP_PROMPTS"); log != "" {
		servePromptFixture(log)
		return
	}
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	log := t.TempDir() + "/prompts"
	cfg := SessionConfig{Binary: binary, Args: []string{"-test.run=^TestACPPromptCarriesImagesAndInstructionsOnce$"}, Env: []string{"SOVIFF_TEST_ACP_PROMPTS=" + log}, Antigravity: true, Workspace: t.TempDir(), Instructions: "GitLab is connected"}
	session, err := (ACPAdapter{}).Open(context.Background(), cfg, newRecordingSink())
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	image := Attachment{Kind: "image", Label: "image.png", MimeType: "image/png", Content: "aW1hZ2U="}
	for _, in := range []TurnInput{{TurnID: "1", Prompt: "Look [Image #1]", Attachments: []Attachment{image}}, {TurnID: "2", Prompt: "Again"}} {
		if err := session.SendTurn(context.Background(), in); err != nil {
			t.Fatal(err)
		}
	}
	raw, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if len(lines) != 2 {
		t.Fatalf("prompts = %q", lines)
	}
	type block struct{ Type, Text, Data, MimeType string }
	var first, second []block
	if json.Unmarshal([]byte(lines[0]), &first) != nil || json.Unmarshal([]byte(lines[1]), &second) != nil {
		t.Fatal(lines)
	}
	if len(first) != 2 || first[0].Text != "GitLab is connected\n\nLook [Image #1]" || first[1] != (block{Type: "image", Data: "aW1hZ2U=", MimeType: "image/png"}) {
		t.Fatalf("first prompt = %+v", first)
	}
	if len(second) != 1 || second[0].Text != "Again" {
		t.Fatalf("second prompt = %+v", second)
	}
}

func servePromptFixture(path string) {
	log, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		os.Exit(1)
	}
	defer log.Close()
	scanner := bufio.NewScanner(os.Stdin)
	encoder := json.NewEncoder(os.Stdout)
	for scanner.Scan() {
		var req struct {
			ID     json.RawMessage
			Method string
			Params struct{ Prompt json.RawMessage }
		}
		if json.Unmarshal(scanner.Bytes(), &req) != nil || req.ID == nil {
			continue
		}
		result := map[string]any{}
		switch req.Method {
		case "initialize":
			result["protocolVersion"] = 1
			result["agentCapabilities"] = map[string]any{"loadSession": true, "promptCapabilities": map[string]any{"image": true}}
		case "session/new":
			result["sessionId"] = "session"
		case "session/prompt":
			_, _ = log.Write(append(req.Params.Prompt, '\n'))
			result["stopReason"] = "end_turn"
		}
		_ = encoder.Encode(map[string]any{"jsonrpc": "2.0", "id": req.ID, "result": result})
	}
}
