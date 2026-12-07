package api

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestCheckCLIProviderStatusWithoutReturningCLIOutput(t *testing.T) {
	binary := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nprintf '%s\\n' 'Logged in as private-user@example.test'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex CLI", Kind: "codex", Binary: binary}}})
	if err != nil || !result.OK || !strings.Contains(result.Detail, "sign-in check succeeded") || strings.Contains(result.Detail, "private-user") || result.Executable != binary {
		t.Fatalf("%+v %v", result, err)
	}
	if err := os.WriteFile(binary, []byte("#!/bin/sh\necho 'Not logged in' >&2\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	result, err = h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex CLI", Kind: "codex", Binary: binary}}})
	if err != nil || result.OK || !result.SignInRequired {
		t.Fatalf("%+v %v", result, err)
	}
}

func TestCheckClaudeParsesSignInWithoutExposingStatusOutput(t *testing.T) {
	for _, test := range []struct {
		name     string
		body     string
		exitCode int
		want     bool
	}{
		{name: "signed in", body: `{"loggedIn":true,"email":"private-user@example.test"}`, want: true},
		{name: "signed out", body: `{"loggedIn":false,"email":"private-user@example.test"}`, exitCode: 1},
		{name: "unsupported", body: `{"email":"private-user@example.test"}`},
	} {
		t.Run(test.name, func(t *testing.T) {
			binary := filepath.Join(t.TempDir(), "claude")
			script := fmt.Sprintf("#!/bin/sh\nprintf '%%s' '%s'\nexit %d\n", test.body, test.exitCode)
			if err := os.WriteFile(binary, []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			h := NewHarness(&Store{Dir: t.TempDir()})
			defer h.Close()
			result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{{ID: "claude", Name: "Claude Code", Kind: "claude", Binary: binary}}})
			if err != nil || result.OK != test.want || strings.Contains(result.Detail, "private-user") || result.Executable != binary {
				t.Fatalf("%+v %v", result, err)
			}
			if result.SignInRequired != (test.name == "signed out") || (result.SignInRequired && !strings.Contains(result.Detail, "claude auth login")) {
				t.Fatal(result.Detail)
			}
		})
	}
}

func TestLoadCodexModelsUsesPaginatedAppServerCatalog(t *testing.T) {
	binary := filepath.Join(t.TempDir(), "codex")
	script := `#!/bin/sh
[ "$1" = app-server ] || exit 2
IFS= read -r init
printf '%s\n' '{"id":1,"result":{}}'
IFS= read -r initialized
IFS= read -r first
printf '%s\n' '{"id":2,"result":{"data":[{"id":"preset-a","model":"gpt-a","displayName":"GPT-A","description":"A test model.","isDefault":true,"supportedReasoningEfforts":[{"reasoningEffort":"xhigh","description":"Extra depth"}]},{"id":"gpt-hidden","hidden":true}],"nextCursor":"page-2"}}'
IFS= read -r second
printf '%s\n' '{"id":3,"result":{"models":[{"id":"gpt-b","defaultReasoningEffort":"ultra","supportedReasoningEfforts":[{"reasoningEffort":"ultra","description":"Deepest"},{"reasoningEffort":"high"}],"serviceTiers":[{"id":"priority","name":"Fast","description":"1.5x speed"}]}]}}'
IFS= read -r config
printf '%s\n' '{"id":22,"result":{"config":{"model":"gpt-b","service_tier":"priority","model_reasoning_effort":"high"}}}'
exec sleep 5
`
	if err := os.WriteFile(binary, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	h := NewHarness(&Store{Dir: dir})
	t.Cleanup(func() { h.Close() })
	req := AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex CLI", Kind: "codex", Binary: binary}}}
	start := time.Now()
	result, err := h.Models(context.Background(), req)
	if err != nil || !result.OK || result.Executable != binary || !reflect.DeepEqual(result.Models, []string{"gpt-a", "gpt-b"}) || time.Since(start) > time.Second {
		t.Fatalf("%+v %v elapsed %v", result, err, time.Since(start))
	}
	options := result.ModelOptions["gpt-b"]
	if result.DefaultModel != "gpt-b" || result.ConfiguredServiceTier != "priority" || options.DefaultReasoningEffort != "high" ||
		!reflect.DeepEqual(options.SupportedReasoningEfforts, []reasoningOption{{Effort: "ultra", Description: "Deepest"}, {Effort: "high"}}) ||
		!reflect.DeepEqual(options.ServiceTiers, []modelServiceTier{{ID: "priority", Name: "Fast", Description: "1.5x speed"}}) ||
		len(result.ModelOptions) != 2 || result.ModelOptions["gpt-a"].DisplayName != "GPT-A" || result.ModelOptions["gpt-a"].Description != "A test model." || result.ModelOptions["gpt-a"].SupportedReasoningEfforts[0].Effort != "xhigh" {
		t.Fatalf("unexpected model controls: %+v", result)
	}
	h.Close()
	if err := os.Remove(binary); err != nil {
		t.Fatal(err)
	}
	h = NewHarness(&Store{Dir: dir})
	cached, err := h.Models(context.Background(), req)
	if err != nil || cached.OK || !reflect.DeepEqual(cached.ModelOptions, result.ModelOptions) || cached.ConfiguredServiceTier != "priority" || !reflect.DeepEqual(cached.Models, result.Models) {
		t.Fatalf("unavailable CLI after restart: %+v %v", cached, err)
	}
	req.Cwd = t.TempDir()
	separate, err := h.Models(context.Background(), req)
	if err != nil || len(separate.Models) != 0 {
		t.Fatalf("unexpected workspace catalog: %+v %v", separate, err)
	}

}

func TestLoadClaudeModelsFallsBackToInitializeWithoutPrompt(t *testing.T) {
	binary := filepath.Join(t.TempDir(), "claude")
	script := `#!/bin/sh
[ "$1" = --output-format ] || exit 2
IFS= read -r listing
case "$listing" in *list_models*) ;; *) exit 3 ;; esac
printf '%s\n' '{"type":"control_response","response":{"subtype":"error","request_id":"hunklo-model-discovery","error":"Unsupported control request"}}'
IFS= read -r initialize
case "$initialize" in *initialize*) ;; *) exit 4 ;; esac
printf '%s\n' '{"type":"control_response","response":{"subtype":"success","request_id":"hunklo-model-discovery","response":{"models":[{"value":"claude-opus-current"},{"value":"claude-sonnet-current"}]}}}'
exec sleep 5
`
	if err := os.WriteFile(binary, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	start := time.Now()
	result, err := h.Models(context.Background(), AgentRequest{Providers: []Provider{{ID: "claude", Name: "Claude Code", Kind: "claude", Binary: binary}}})
	if err != nil || !result.OK || result.Executable != binary || !reflect.DeepEqual(result.Models, []string{"claude-opus-current", "claude-sonnet-current"}) || time.Since(start) > time.Second {
		t.Fatalf("%+v %v elapsed %v", result, err, time.Since(start))
	}
}

func TestAntigravityModelCatalogRestoresAfterLogout(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "agy")
	marker := filepath.Join(dir, "models-available")
	script := "#!/bin/sh\n" +
		"if [ \"$1\" = acp ]; then exit 1; fi\n" +
		"if [ \"$1\" = models ]; then if [ -f \"$MODEL_MARKER\" ]; then printf 'gemini-4-neon\\tGemini 4 Neon\\n'; fi; exit 0; fi\n" +
		"exit 2\n"
	if err := os.WriteFile(binary, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	config := fmt.Sprintf(`[{"id":"antigravity","name":"Antigravity","kind":"acp","binary":%q,"args":["acp"],"env":{"MODEL_MARKER":%q}}]`, binary, marker)
	if err := os.WriteFile(filepath.Join(dir, "agent-providers.json"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: dir})
	defer h.Close()
	catalog, err := h.accountCatalog()
	if err != nil {
		t.Fatal(err)
	}
	account, err := catalog.Add(dir, "antigravity", "Saved", false)
	if err != nil {
		t.Fatal(err)
	}
	catalog.Active["antigravity"] = account.ID
	if err := h.saveAccountCatalog(catalog); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(marker, []byte("models"), 0600); err != nil {
		t.Fatal(err)
	}
	req := AgentRequest{Providers: []Provider{{ID: "antigravity", Name: "Antigravity", Kind: "acp", Binary: binary}}}
	first, err := h.Models(context.Background(), req)
	if err != nil || !reflect.DeepEqual(first.Models, []string{"gemini-4-neon"}) {
		t.Fatalf("initial Antigravity models: %+v %v", first, err)
	}
	if err := os.Remove(marker); err != nil {
		t.Fatal(err)
	}
	catalog.Active["antigravity"] = ""
	if err := h.saveAccountCatalog(catalog); err != nil {
		t.Fatal(err)
	}
	loggedOut, err := h.Models(context.Background(), req)
	if err != nil || !reflect.DeepEqual(loggedOut.Models, first.Models) {
		t.Fatalf("model catalog after logout: %+v %v", loggedOut, err)
	}
}

func TestRetiredProfileCannotDiscoverModels(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "agent-providers.json"), []byte(`[{"id":"saved","kind":"openai","keyEnv":"OLD_API_KEY"}]`), 0600); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: dir})
	defer h.Close()
	if _, err := h.Models(context.Background(), AgentRequest{Provider: "saved"}); err == nil {
		t.Fatal("retired provider still available")
	}
}

func TestLoadCLICancellationTerminatesModelDiscovery(t *testing.T) {
	binary := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nsleep 5 &\nwait\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	start := time.Now()
	result, err := h.Models(ctx, AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex CLI", Kind: "codex", Binary: binary}}})
	if err != nil || result.OK || !strings.Contains(result.Detail, "cancelled") || time.Since(start) > time.Second {
		t.Fatalf("%+v %v elapsed %v", result, err, time.Since(start))
	}
}

func TestCheckCLIRunsWithDesktopSearchPath(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	home := t.TempDir()
	volta := filepath.Join(home, ".volta", "bin")
	if err := os.MkdirAll(volta, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(node, filepath.Join(volta, "node")); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	t.Setenv("PATH", "/usr/bin:/bin")
	binary := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(binary, []byte("#!/usr/bin/env node\nprocess.stdout.write('')\n"), 0700); err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex CLI", Kind: "codex", Binary: binary}}})
	if err != nil || !result.OK {
		t.Fatalf("%+v %v", result, err)
	}
}

func TestAntigravityProviderDiscovery(t *testing.T) {
	for _, tc := range []struct{ config, id, binary string }{
		{"", "antigravity", "agy"},
		{`[{"id":"local","kind":"openai-compatible","name":"Local"}]`, "antigravity", "agy"},
		{`[{"id":"acp-existing","kind":"acp","name":"My agent","binary":"/opt/bin/agy","args":["acp"],"loginArgs":["acp","--login"]}]`, "acp-existing", "/opt/bin/agy"},
	} {
		dir := t.TempDir()
		if tc.config != "" {
			if err := os.WriteFile(filepath.Join(dir, "agent-providers.json"), []byte(tc.config), 0600); err != nil {
				t.Fatal(err)
			}
		}
		h := NewHarness(&Store{Dir: dir})
		providers, err := h.Providers()
		h.Close()
		if err != nil {
			t.Fatal(err)
		}
		var matches []Provider
		for _, p := range providers {
			if isAntigravity(p) {
				matches = append(matches, p)
			}
		}
		if len(matches) != 1 || matches[0].Effort != "medium" || matches[0].ID != tc.id || matches[0].Binary != tc.binary || !reflect.DeepEqual(matches[0].Args, []string{"acp"}) || !reflect.DeepEqual(matches[0].LoginArgs, []string{"acp", "--login"}) {
			t.Fatalf("unexpected Antigravity configurations: %+v", matches)
		}
	}
}

func TestAgentLaunchOptionsSurviveRestart(t *testing.T) {
	state := &Store{Dir: t.TempDir()}
	h := NewHarness(state)
	patch := json.RawMessage(`{"effort":"","model":"selected","environmentText":"A='two words' B=a=b","addArgument":"--flag 'one value'"}`)
	err := h.updateAgent("antigravity", patch)
	h.Close()
	if err != nil {
		t.Fatal(err)
	}
	h = NewHarness(state)
	defer h.Close()
	p, err := h.savedProvider("antigravity")
	if err != nil || p.Effort != "" || p.Model != "selected" || p.Env["A"] != "two words" || p.Env["B"] != "a=b" || !reflect.DeepEqual(p.ExtraArgs, []string{"--flag", "one value"}) {
		t.Fatalf("saved options: %+v, error %v", p, err)
	}
	if err := h.updateAgent(p.ID, json.RawMessage(`{"environmentText":"A=one invalid"}`)); err == nil {
		t.Fatal("invalid environment accepted")
	}
	if saved, _ := h.savedProvider(p.ID); !reflect.DeepEqual(p.Env, saved.Env) {
		t.Fatal("partial environment update")
	}
}
