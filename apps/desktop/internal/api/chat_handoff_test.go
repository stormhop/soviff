package api

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestHandoffChatCarriesModelEffortAndContext(t *testing.T) {
	repoPath := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	if err := h.Configure(AgentRequest{Providers: []Provider{
		{ID: "fake", Name: "Fake", Kind: "fake", Binary: testcli.Placeholder()},
		{ID: "other", Name: "Other", Kind: "fake", Binary: testcli.Placeholder()},
	}}); err != nil {
		t.Fatal(err)
	}
	started, err := h.SendThread(ThreadSendRequest{Repo: repoPath, Provider: "fake", Prompt: "Fix the login form\nCheck the password field"})
	if err != nil {
		t.Fatal(err)
	}
	if started.Thread.Title != "Fix the login form" {
		t.Fatalf("generated title = %q", started.Thread.Title)
	}
	waitThread(t, h, started.Thread.ID)
	for _, mode := range []string{"focused", "full"} {
		modelID := "large"
		handed, err := h.HandoffChat(HandoffRequest{ID: started.Thread.ID, Provider: "other", Model: &modelID, Settings: model.TurnSettings{Effort: "high"}, Context: mode})
		if err != nil {
			t.Fatal(err)
		}
		done := waitThread(t, h, handed.Thread.ID)
		if done.Thread.Provider != "other" || done.Thread.Model != "large" || done.Thread.Settings.Effort != "high" {
			t.Fatalf("%s: thread = %+v", mode, done.Thread)
		}
		var prompt string
		for _, item := range done.Items {
			if item.Kind == model.ItemUserMessage {
				var p model.MessagePayload
				_ = json.Unmarshal(item.Payload, &p)
				prompt = p.Text
				break
			}
		}
		path := ""
		for _, line := range strings.Split(prompt, "\n") {
			if strings.HasSuffix(line, "transcript.md") {
				path = line
			}
		}
		record, err := os.ReadFile(path)
		if err != nil || !strings.Contains(string(record), "## User\n\nFix the login form") {
			t.Fatalf("%s: transcript %q %v in prompt %q", mode, record, err, prompt)
		}
		if !strings.Contains(prompt, `previous Fake session`) || !strings.Contains(prompt, "Briefly state where the previous session stopped") {
			t.Fatalf("%s: prompt %q", mode, prompt)
		}
		if got := strings.Contains(prompt, "Check the password field"); got != (mode == "focused") {
			t.Fatalf("%s: inline context = %v in %q", mode, got, prompt)
		}
	}
	if _, err := h.HandoffChat(HandoffRequest{ID: started.Thread.ID, Provider: "other", Context: "everything"}); err == nil {
		t.Fatal("unknown context accepted")
	}
}
