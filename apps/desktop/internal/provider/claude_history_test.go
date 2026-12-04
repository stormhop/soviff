package provider

import (
	"strings"
	"testing"
)

func TestClaudeRewindSkipsLocalCommandCaveat(t *testing.T) {
	raw := `{"type":"user","uuid":"first","parentUuid":null}
{"type":"user","isMeta":true,"uuid":"caveat","parentUuid":"assistant","message":{"content":"<local-command-caveat>"}}
{"type":"user","uuid":"prompt","parentUuid":"caveat"}`
	for key, want := range map[string]string{"first": "", "prompt": "assistant"} {
		got, found, err := claudePromptParent(strings.NewReader(raw), key)
		if err != nil || !found || got != want {
			t.Fatal(key, got, found, err)
		}
	}
}
