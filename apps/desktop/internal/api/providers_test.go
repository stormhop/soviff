package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestCheckAPIProviderProtocolsAndCredentials(t *testing.T) {
	for _, kind := range []string{"openai", "openai-compatible", "anthropic"} {
		t.Run(kind, func(t *testing.T) {
			secret := "fixture-secret"
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/v1/models" {
					t.Errorf("path = %s", r.URL.Path)
				}
				if kind == "anthropic" {
					if r.Header.Get("x-api-key") != secret || r.Header.Get("anthropic-version") != "2023-06-01" {
						t.Errorf("Anthropic authentication headers missing")
					}
				} else if kind == "openai" {
					if r.Header.Get("Authorization") != "Bearer "+secret {
						t.Errorf("OpenAI authorization header missing")
					}
				} else if r.Header.Get("Authorization") != "" {
					t.Errorf("keyless local server received an authorization header")
				}
				fmt.Fprint(w, `{"data":[{"id":"model-a"},{"id":"model-a"}],"models":[{"id":"model-b"}]}`)
			}))
			defer server.Close()
			p := Provider{ID: "fixture", Name: "Fixture", Kind: kind, BaseURL: server.URL + "/v1"}
			key := secret
			if kind == "openai-compatible" {
				p.BaseURL = strings.Replace(server.URL, "127.0.0.1", "localhost", 1) + "/v1"
				key = ""
			}
			h := NewHarness(&Store{Dir: t.TempDir()})
			defer h.Close()
			result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{p}, Keys: map[string]string{"fixture": key}})
			if err != nil || !result.OK || len(result.Models) != 2 || result.Models[0] != "model-a" || result.Models[1] != "model-b" || !strings.Contains(result.Detail, "Connected") {
				t.Fatalf("%+v %v", result, err)
			}
		})
	}
}

func TestCheckUsesImplicitCredentialsOnlyForMatchingProvider(t *testing.T) {
	const secret = "saved-fixture-secret"
	var requests int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests++
		if r.Header.Get("Authorization") != "Bearer "+secret {
			t.Error("saved credential was not used for matching provider")
		}
		fmt.Fprint(w, `{"data":[{"id":"model-a"}]}`)
	}))
	defer server.Close()
	provider := Provider{ID: "saved", Name: "Saved", Kind: "openai", Model: "model-a", BaseURL: server.URL + "/v1"}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{provider}, Keys: map[string]string{"saved": secret}}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{provider}}); err != nil {
		t.Fatal(err)
	}
	changed := provider
	changed.BaseURL += "/changed"
	result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{changed}})
	if err != nil || !strings.Contains(result.Detail, "Enter an API key") {
		t.Fatalf("%+v %v", result, err)
	}
	if requests != 1 {
		t.Fatalf("request count = %d", requests)
	}
}

func TestProviderReadinessAndKeyRemoval(t *testing.T) {
	t.Setenv("PROVIDER_FIXTURE_KEY", "env-fixture-key")
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	providers := []Provider{
		{ID: "missing-model", Name: "Missing model", Kind: "openai", BaseURL: "https://api.example.test/v1", KeyEnv: "PROVIDER_FIXTURE_KEY"},
		{ID: "ready", Name: "Ready", Kind: "openai", Model: "model-a", BaseURL: "https://api.example.test/v1", KeyEnv: "PROVIDER_FIXTURE_KEY"},
		{ID: "local", Name: "Local", Kind: "openai-compatible", Model: "model-a", BaseURL: "http://127.0.0.1:11434/v1"},
	}
	if err := h.Configure(AgentRequest{Providers: providers, Keys: map[string]string{"ready": "saved-key", "removed": "orphan-key"}}); err != nil {
		t.Fatal(err)
	}
	if h.keys["removed"] != "" {
		t.Fatal("removed provider credential was retained")
	}
	current, err := h.Providers()
	if err != nil {
		t.Fatal(err)
	}
	byID := make(map[string]Provider)
	for _, p := range current {
		byID[p.ID] = p
	}
	if byID["missing-model"].Ready || !byID["missing-model"].HasKey || !byID["ready"].Ready || !byID["ready"].HasKey || !byID["local"].Ready || byID["local"].HasKey {
		t.Fatalf("%+v", byID)
	}
}

func TestCheckProviderRedactsRejectedCredentials(t *testing.T) {
	const secret = "secret-that-must-not-be-returned"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		fmt.Fprintf(w, `{"error":{"message":"Invalid API key %s"}}`, secret)
	}))
	defer server.Close()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{{ID: "fixture", Name: "Fixture", Kind: "openai", BaseURL: server.URL + "/v1", Model: "model-a"}}, Keys: map[string]string{"fixture": secret}})
	if err != nil || result.OK || !strings.Contains(result.Detail, "[redacted]") || strings.Contains(result.Detail, secret) {
		t.Fatalf("%+v %v", result, err)
	}
}

func TestCheckProviderRedirectsAreRejected(t *testing.T) {
	targetRequests := 0
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		targetRequests++
		fmt.Fprint(w, `{"data":[{"id":"model-a"}]}`)
	}))
	defer target.Close()
	redirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL+"/v1/models", http.StatusFound)
	}))
	defer redirect.Close()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{{ID: "fixture", Name: "Fixture", Kind: "openai-compatible", BaseURL: redirect.URL + "/v1", Model: "model-a"}}, Keys: map[string]string{"fixture": "redirect-secret"}})
	if err != nil || result.OK || !strings.Contains(result.Detail, "redirects are disabled") {
		t.Fatalf("%+v %v", result, err)
	}
	if targetRequests != 0 {
		t.Fatalf("redirect target received %d requests", targetRequests)
	}
}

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

func TestCheckProviderHasBoundedTimeout(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(11 * time.Second)
		fmt.Fprint(w, `{"data":[]}`)
	}))
	defer server.Close()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	start := time.Now()
	result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{{ID: "fixture", Name: "Fixture", Kind: "openai-compatible", BaseURL: server.URL + "/v1", Model: "model-a"}}})
	if err != nil || result.OK || time.Since(start) > 11*time.Second || !strings.Contains(result.Detail, "deadline exceeded") {
		t.Fatalf("%+v %v elapsed %v", result, err, time.Since(start))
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
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	start := time.Now()
	result, err := h.Models(context.Background(), AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex CLI", Kind: "codex", Binary: binary}}})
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

func TestLoadAPIModelsFollowsPaginationAndModelShapes(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer fixture-key" {
			t.Errorf("authorization = %q", r.Header.Get("Authorization"))
		}
		if r.URL.Query().Get("after") == "" {
			fmt.Fprint(w, `{"data":[{"id":"model-a"}],"has_more":true,"last_id":"cursor-a"}`)
			return
		}
		if r.URL.Query().Get("after") != "cursor-a" {
			t.Errorf("after = %q", r.URL.Query().Get("after"))
		}
		fmt.Fprint(w, `{"models":[{"slug":"model-b"},"model-c"]}`)
	}))
	defer server.Close()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	result, err := h.Models(context.Background(), AgentRequest{Providers: []Provider{{ID: "draft", Name: "Draft API", Kind: "openai", BaseURL: server.URL + "/v1"}}, Keys: map[string]string{"draft": "fixture-key"}})
	if err != nil || !result.OK || !reflect.DeepEqual(result.Models, []string{"model-a", "model-b", "model-c"}) {
		t.Fatalf("%+v %v", result, err)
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

func TestCheckDoesNotReturnCredentialsInModelIDs(t *testing.T) {
	const secret = "hidden-model-secret"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"data":[{"id":"%s"}]}`, secret)
	}))
	defer server.Close()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{{ID: "fixture", Name: "Fixture", Kind: "openai", BaseURL: server.URL + "/v1", Model: "model-a"}}, Keys: map[string]string{"fixture": secret}})
	if err != nil || !result.OK || strings.Contains(strings.Join(result.Models, " "), secret) || !strings.Contains(result.Models[0], "[redacted]") {
		t.Fatalf("%+v %v", result, err)
	}
}

func TestLoopbackProviderMatchesAllowedHTTPHosts(t *testing.T) {
	for _, test := range []struct {
		host string
		want bool
	}{
		{host: "localhost:11434", want: true},
		{host: "127.0.0.1:11434", want: true},
		{host: "[::1]:11434", want: true},
		{host: "127.0.0.2:11434"},
		{host: "0.0.0.0:11434"},
		{host: "localhost.example.test:11434"},
	} {
		p := Provider{Kind: "openai-compatible", BaseURL: "http://" + test.host + "/v1"}
		if got := loopbackProvider(p); got != test.want {
			t.Errorf("%s: got %v, want %v", test.host, got, test.want)
		}
	}
}

func TestCheckProviderAcceptsBoundedLargeModelCatalog(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"data":[{"id":"model-a"}],"padding":"`)
		_, _ = w.Write([]byte(strings.Repeat("x", providerModelsLimit-1024)))
		fmt.Fprint(w, `"}`)
	}))
	defer server.Close()
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{{ID: "fixture", Name: "Fixture", Kind: "openai", BaseURL: server.URL + "/v1", Model: "model-a"}}, Keys: map[string]string{"fixture": "fixture-secret"}})
	if err != nil || !result.OK || len(result.Models) != 1 || result.Models[0] != "model-a" {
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
