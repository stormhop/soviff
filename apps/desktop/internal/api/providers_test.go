package api

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

func init() {
	mode := os.Getenv("SOVIFF_PROVIDER_HELPER")
	if mode == "" {
		return
	}
	switch mode {
	case "status":
		_, _ = os.Stdout.WriteString(os.Getenv("SOVIFF_PROVIDER_OUTPUT"))
		if code := os.Getenv("SOVIFF_PROVIDER_EXIT"); code != "" {
			os.Exit(1)
		}
		os.Exit(0)
	case "codex-models":
		reader := bufio.NewReader(os.Stdin)
		writer := bufio.NewWriter(os.Stdout)
		read := func() {
			if _, err := reader.ReadString('\n'); err != nil {
				os.Exit(2)
			}
		}
		write := func(response string) {
			if _, err := writer.WriteString(response + "\n"); err != nil || writer.Flush() != nil {
				os.Exit(3)
			}
		}
		read()
		write("{\"id\":1,\"result\":{}}")
		read()
		read()
		write("{\"id\":2,\"result\":{\"data\":[{\"id\":\"preset-a\",\"model\":\"gpt-a\",\"displayName\":\"GPT-A\",\"description\":\"A test model.\",\"isDefault\":true,\"supportedReasoningEfforts\":[{\"reasoningEffort\":\"xhigh\",\"description\":\"Extra depth\"}]},{\"id\":\"gpt-hidden\",\"hidden\":true}],\"nextCursor\":\"page-2\"}}")
		read()
		write("{\"id\":3,\"result\":{\"models\":[{\"id\":\"gpt-b\",\"defaultReasoningEffort\":\"ultra\",\"supportedReasoningEfforts\":[{\"reasoningEffort\":\"ultra\",\"description\":\"Deepest\"},{\"reasoningEffort\":\"high\"}],\"serviceTiers\":[{\"id\":\"priority\",\"name\":\"Fast\",\"description\":\"1.5x speed\"}]}]}}")
		read()
		write("{\"id\":22,\"result\":{\"config\":{\"model\":\"gpt-b\",\"service_tier\":\"priority\",\"model_reasoning_effort\":\"high\"}}}")
		select {}
	case "codex-models-custom":
		reader := bufio.NewReader(os.Stdin)
		writer := bufio.NewWriter(os.Stdout)
		read := func() {
			if _, err := reader.ReadString('\n'); err != nil {
				os.Exit(2)
			}
		}
		write := func(response string) {
			_, _ = writer.WriteString(response + "\n")
			_ = writer.Flush()
		}
		read()
		write("{\"id\":1,\"result\":{}}")
		read()
		read()
		write("{\"id\":2,\"result\":{\"data\":" + os.Getenv("SOVIFF_PROVIDER_ENTRIES") + "}}")
		read()
		write("{\"id\":22,\"result\":{\"config\":{\"model\":\"hidden\",\"model_reasoning_effort\":\"high\"}}}")
		select {}
	case "claude-models":
		reader := bufio.NewReader(os.Stdin)
		writer := bufio.NewWriter(os.Stdout)
		if _, err := reader.ReadString('\n'); err != nil {
			os.Exit(2)
		}
		_, _ = writer.WriteString("{\"type\":\"control_response\",\"response\":{\"subtype\":\"error\",\"request_id\":\"soviff-model-discovery\",\"error\":\"Unsupported control request\"}}\n")
		_ = writer.Flush()
		if _, err := reader.ReadString('\n'); err != nil {
			os.Exit(3)
		}
		_, _ = writer.WriteString("{\"type\":\"control_response\",\"response\":{\"subtype\":\"success\",\"request_id\":\"soviff-model-discovery\",\"response\":{\"models\":[{\"value\":\"claude-opus-current\"},{\"value\":\"claude-sonnet-current\"}]}}}\n")
		_ = writer.Flush()
		select {}
	case "agy-models":
		if len(os.Args) > 1 && os.Args[1] == "acp" {
			os.Exit(1)
		}
		if _, err := os.Stat(os.Getenv("MODEL_MARKER")); err == nil {
			_, _ = os.Stdout.WriteString("gemini-4-neon\tGemini 4 Neon\n")
		}
		os.Exit(0)
	case "usage":
		calls := os.Getenv("SOVIFF_PROVIDER_CALLS")
		file, err := os.OpenFile(calls, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
		if err == nil {
			_, _ = file.WriteString("call\n")
			_ = file.Close()
		}
		ready := os.Getenv("SOVIFF_PROVIDER_READY")
		if _, err := os.Stat(ready); os.IsNotExist(err) {
			_ = os.WriteFile(ready, []byte("ready"), 0600)
			os.Exit(1)
		}
		_, _ = os.Stdout.WriteString("{\"groups\":[{\"name\":\"Models\",\"buckets\":[{\"name\":\"Weekly\",\"remaining_fraction\":0.76}]}]}\n")
		os.Exit(0)
	case "wait":
		select {}
	}
	os.Exit(5)
}

func providerHelperBinary(t *testing.T, dir, name string) string {
	t.Helper()
	current, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	target := filepath.Join(dir, name)
	if err := os.Link(current, target); err != nil {
		source, openErr := os.Open(current)
		if openErr != nil {
			t.Fatal(openErr)
		}
		defer source.Close()
		output, createErr := os.Create(target)
		if createErr != nil {
			t.Fatal(createErr)
		}
		if _, err = io.Copy(output, source); err != nil {
			output.Close()
			t.Fatal(err)
		}
		if err := output.Close(); err != nil {
			t.Fatal(err)
		}
	}
	return target
}

func TestCheckCLIProviderStatusWithoutReturningCLIOutput(t *testing.T) {
	binary := providerHelperBinary(t, t.TempDir(), "codex")
	t.Setenv("SOVIFF_PROVIDER_HELPER", "status")
	t.Setenv("SOVIFF_PROVIDER_OUTPUT", "Logged in as private-user@example.test\n")
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	result, err := h.CheckProvider(context.Background(), AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex CLI", Kind: "codex", Binary: binary}}})
	if err != nil || !result.OK || !strings.Contains(result.Detail, "sign-in check succeeded") || strings.Contains(result.Detail, "private-user") || result.Executable != binary {
		t.Fatalf("%+v %v", result, err)
	}
	t.Setenv("SOVIFF_PROVIDER_OUTPUT", "Not logged in\n")
	t.Setenv("SOVIFF_PROVIDER_EXIT", "1")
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
			binary := providerHelperBinary(t, t.TempDir(), "claude")
			t.Setenv("SOVIFF_PROVIDER_HELPER", "status")
			t.Setenv("SOVIFF_PROVIDER_OUTPUT", test.body)
			if test.exitCode != 0 {
				t.Setenv("SOVIFF_PROVIDER_EXIT", "1")
			} else {
				t.Setenv("SOVIFF_PROVIDER_EXIT", "")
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
	binary := providerHelperBinary(t, t.TempDir(), "codex")
	t.Setenv("SOVIFF_PROVIDER_HELPER", "codex-models")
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
	if err != nil || cached.OK || !cached.CachedModels || cached.DefaultModel != "" || !reflect.DeepEqual(cached.ModelOptions, result.ModelOptions) || cached.ConfiguredServiceTier != "priority" || !reflect.DeepEqual(cached.Models, result.Models) {
		t.Fatalf("unavailable CLI after restart: %+v %v", cached, err)
	}
	req.Cwd = t.TempDir()
	separate, err := h.Models(context.Background(), req)
	if err != nil || len(separate.Models) != 0 {
		t.Fatalf("unexpected workspace catalog: %+v %v", separate, err)
	}

}

func TestLoadClaudeModelsFallsBackToInitializeWithoutPrompt(t *testing.T) {
	binary := providerHelperBinary(t, t.TempDir(), "claude")
	t.Setenv("SOVIFF_PROVIDER_HELPER", "claude-models")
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
	binary := providerHelperBinary(t, dir, "agy")
	marker := filepath.Join(dir, "models-available")
	t.Setenv("SOVIFF_PROVIDER_HELPER", "agy-models")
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
	binary := providerHelperBinary(t, t.TempDir(), "codex")
	t.Setenv("SOVIFF_PROVIDER_HELPER", "wait")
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
	home := t.TempDir()
	volta := filepath.Join(home, ".volta", "bin")
	if err := os.MkdirAll(volta, 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("PATH", "/usr/bin:/bin")
	t.Setenv("SOVIFF_PROVIDER_HELPER", "status")
	t.Setenv("SOVIFF_PROVIDER_OUTPUT", "Logged in\n")
	binary := providerHelperBinary(t, volta, "codex")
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

func TestCodexModelsIgnoreUnlistedConfigAndSeparateAccounts(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("HOME", dir)
	binary := providerHelperBinary(t, dir, "codex")
	h := NewHarness(&Store{Dir: dir})
	defer h.Close()
	req := AgentRequest{Providers: []Provider{{ID: "codex", Name: "Codex", Kind: "codex", Binary: binary}}}
	serve := func(entries string) {
		t.Helper()
		t.Setenv("SOVIFF_PROVIDER_HELPER", "codex-models-custom")
		t.Setenv("SOVIFF_PROVIDER_ENTRIES", entries)
	}
	serve(`[{"id":"visible","isDefault":true,"defaultReasoningEffort":"low","supportedReasoningEfforts":[{"reasoningEffort":"high"}]},{"id":"hidden","hidden":true}]`)
	original, err := h.Models(t.Context(), req)
	if err != nil || !original.OK || original.DefaultModel != "visible" || original.ModelOptions["visible"].DefaultReasoningEffort != "low" || !reflect.DeepEqual(original.Models, []string{"visible"}) {
		t.Fatal(original, err)
	}
	serve("[]")
	empty, err := h.Models(t.Context(), req)
	if err != nil || !empty.OK || empty.CachedModels || len(empty.Models) != 0 || empty.DefaultModel != "" {
		t.Fatal(empty, err)
	}
	if err = os.Remove(binary); err != nil {
		t.Fatal(err)
	}
	unavailable, err := h.Models(t.Context(), req)
	if err != nil || len(unavailable.Models) != 0 || unavailable.CachedModels {
		t.Fatal(unavailable, err)
	}
	binary = providerHelperBinary(t, dir, "codex")
	req.Providers[0].Binary = binary
	serve(`[{"id":"visible","isDefault":true}]`)
	if restored, err := h.Models(t.Context(), req); err != nil || restored.DefaultModel != "visible" {
		t.Fatal(restored, err)
	}
	if err = os.Remove(binary); err != nil {
		t.Fatal(err)
	}
	catalog, err := h.accountCatalog()
	if err != nil {
		t.Fatal(err)
	}
	other, err := catalog.Add(dir, "codex", "Second", false)
	if err != nil {
		t.Fatal(err)
	}
	catalog.Active["codex"] = other.ID
	if err = h.saveAccountCatalog(catalog); err != nil {
		t.Fatal(err)
	}
	switched, err := h.Models(t.Context(), req)
	if err != nil || switched.CachedModels || len(switched.Models) != 0 || switched.DefaultModel != "" {
		t.Fatal(switched, err)
	}
}
