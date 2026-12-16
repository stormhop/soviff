package pty

import "testing"

func TestWindowsAccountChoiceRequiresRecognizedAgentAndExplicitConfirmation(t *testing.T) {
	c := AccountSwitch{Provider: "claude", Policy: "ask", Binary: "C:\\Tools\\claude.exe", HomeKey: "CLAUDE_CONFIG_DIR", SystemHome: "C:\\current", To: "next"}
	s := &session{pid: 8, info: Info{Spec: Spec{Shell: "C:\\Windows\\cmd.exe", WorkspaceID: "project"}}}
	s.setAccountChoice(c)
	if s.info.AccountSwitch != nil {
		t.Fatal("unrelated shell was selected")
	}
	s.info.Shell = c.Binary
	s.info.Args = []string{"auth", "login"}
	s.setAccountChoice(c)
	if s.info.AccountSwitch != nil {
		t.Fatal("interactive login was selected")
	}
	s.info.Args = []string{"--resume", "session", "--fork-session"}
	s.setAccountChoice(c)
	if choice := s.info.AccountSwitch; choice == nil || choice.PID != 8 || choice.Resumable || choice.Account != "next" {
		t.Fatal(choice)
	}
	d := &daemon{}
	if d.resumeAccount(s, 8, "next", 0) == nil || d.resumeAccount(s, 7, "next", -1) == nil {
		t.Fatal("accepted automatic or stale switch")
	}
}
