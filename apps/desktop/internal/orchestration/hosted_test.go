package orchestration

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestHostedCommandsMarkEveryChange(t *testing.T) {
	changes := 0
	for method := range commands {
		service, command, _ := strings.Cut(method, ".")
		if service != "github" && service != "gitlab" {
			continue
		}
		reads := strings.HasSuffix(command, "-list") || strings.HasSuffix(command, "-show") || strings.HasSuffix(command, "-diff") || command == "job-log"
		if changesHosted(command) == reads {
			t.Errorf("%s must either read or change", method)
		}
		if !reads {
			changes++
			if strings.Contains(" "+commands[method]+" ", " repo ") {
				t.Errorf("%s must stay in the repository of the chat", method)
			}
		}
	}
	if changes != 12 {
		t.Fatal(changes)
	}
}

func TestHostedCommandsNeedAChat(t *testing.T) {
	calls := 0
	s := New(nil, Host{Hosted: func(context.Context, string, string, string, bool, Flags) (any, error) {
		calls++
		return nil, nil
	}})
	_, _, err := s.Run(t.Context(), "", "gitlab.issue-list", Flags{})
	if failure := Failed(err).Error; failure.Code != "invalid_caller" || calls != 0 {
		t.Fatal(err, calls)
	}
}

func TestServiceSkills(t *testing.T) {
	roots := map[string]string{"claude": t.TempDir(), "codex": t.TempDir()}
	for _, service := range []string{"jira", "github", "gitlab"} {
		text, err := ServiceGuide(service)
		if err != nil || !strings.Contains(text, "name: soviff-"+service+"\n") {
			t.Fatal(service, err)
		}
		if state, err := ServiceCoverage(roots, service, true); err != nil || state["claude"] != "Ready" || state["codex"] != "Ready" {
			t.Fatal(state, err)
		}
	}
}

func TestSkillWithWindowsLineEndingsIsReady(t *testing.T) {
	roots := map[string]string{"claude": t.TempDir(), "codex": t.TempDir()}
	text, err := ServiceGuide("jira")
	if err != nil || strings.Contains(text, "\r") {
		t.Fatalf("guide %q %v", text, err)
	}
	for _, root := range roots {
		path := filepath.Join(root, "skills", "soviff-jira", "SKILL.md")
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(strings.ReplaceAll(text, "\n", "\r\n")), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if state, err := ServiceCoverage(roots, "jira", true); err != nil || state["claude"] != "Ready" || state["codex"] != "Ready" {
		t.Fatal(state, err)
	}
}
