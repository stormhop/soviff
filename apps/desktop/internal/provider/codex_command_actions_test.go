package provider

import (
	"encoding/json"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestClassifyCodexCommandActions(t *testing.T) {
	cases := []struct {
		name    string
		actions []codexCommandAction
		class   string
		target  string
	}{
		{"none", nil, "", ""},
		{"unknown only", []codexCommandAction{{Type: "unknown"}}, "", ""},
		{"read", []codexCommandAction{{Type: "read", Path: "a.go"}}, "read", "a.go"},
		{"read beside unknown", []codexCommandAction{{Type: "unknown"}, {Type: "read", Path: "a.go"}}, "read", "a.go"},
		{"two reads", []codexCommandAction{{Type: "read", Path: "a.go"}, {Type: "read", Path: "b.go"}}, "read", ""},
		{"search", []codexCommandAction{{Type: "search", Query: "TODO", Path: "src"}}, "search", "TODO"},
		{"list", []codexCommandAction{{Type: "listFiles", Path: "src"}}, "listFiles", "src"},
		{"mixed", []codexCommandAction{{Type: "read", Path: "a.go"}, {Type: "search", Query: "x"}}, "", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			class, target := classifyCodexCommandActions(tc.actions)
			if class != tc.class || target != tc.target {
				t.Fatalf("got %q %q, want %q %q", class, target, tc.class, tc.target)
			}
		})
	}
}

func TestCodexCommandItemCarriesActionAndDuration(t *testing.T) {
	session := &codexAppSession{itemIDs: map[string]string{}}
	raw := json.RawMessage(`{"type":"commandExecution","id":"c1","command":"/bin/zsh -lc 'cat a.go'","cwd":"/repo","status":"completed","aggregatedOutput":"package a\n","exitCode":0,"durationMs":42,"commandActions":[{"type":"read","command":"cat a.go","name":"a.go","path":"a.go"}]}`)
	item, ok := session.mapCodexItem("t1", raw, model.ItemCompleted)
	if !ok || item.Kind != model.ItemCommand {
		t.Fatalf("item %+v ok %v", item, ok)
	}
	var payload model.CommandPayload
	if err := json.Unmarshal(item.Payload, &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Action != "read" || payload.Target != "a.go" || payload.DurationMS != 42 {
		t.Fatalf("payload %+v", payload)
	}
}

func TestUnwrapCodexShell(t *testing.T) {
	for in, want := range map[string]string{
		"/bin/zsh -lc 'cat sample.txt'":     "cat sample.txt",
		"/bin/zsh -lc pwd":                  "pwd",
		"bash -c 'echo '\\''hi'\\'''":       "echo 'hi'",
		"/bin/zsh -lc \"echo $HOME && ls\"": "/bin/zsh -lc \"echo $HOME && ls\"",
		"npm test":                          "npm test",
		"/bin/zsh -lc 'a' extra":            "/bin/zsh -lc 'a' extra",
	} {
		if got := unwrapCodexShell(in); got != want {
			t.Errorf("unwrapCodexShell(%q) = %q, want %q", in, got, want)
		}
	}
}
