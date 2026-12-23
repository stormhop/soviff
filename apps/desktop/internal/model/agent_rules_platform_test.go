package model

import "testing"

func TestCommandRulesMatchWindowsProgramNames(t *testing.T) {
	for _, tc := range []struct {
		pattern, command string
		want             bool
	}{
		{"git push", "git push", true},
		{"git push", "git.exe push", true},
		{"git push", "GIT push", true},
		{"git push", "Git.EXE -C repo push", true},
		{"git.exe push", "git push", true},
		{"GIT push", "git push", true},
		{"git push", `C:\Git\cmd\git.exe push`, true},
		{"git push", `"C:\Program Files\Git\cmd\git.exe" push`, true},
		{"git push", `'C:\Program Files\Git\cmd\git.exe' push`, true},
		{"git push", `& "C:\Program Files (x86)\Git\bin\git.exe" push`, true},
		{"git push", `cd "C:\Program Files\" && "C:\Program Files\Git\cmd\git.exe" push`, true},
		{"git push", `"/c/Program Files/Git/cmd/git" push`, true},
		{"git push", `/c/Program\ Files\ \(x86\)/Git/cmd/git.exe push`, true},
		{"git push", `"C:\Program Files\Git\bin\bash.exe" -lc "git push"`, true},
		{"git push", `bash -c "'C:\Program Files\Git\cmd\git.exe' push origin a/b"`, true},
		{"git push", `bash -c "\"C:\Program Files\Git\cmd\git.exe\" push"`, true},
		{"git push", `bash -c "cd /x && git push origin a/b"`, true},
		{"npm publish", "npm.cmd publish", true},
		{"*.exe push", "git.exe push", true},
		{"*.exe push", "git push", false},
		{"git push", "git.exe pull", false},
		{"git push", "git PUSH", false},
		{"git push", "gitk.exe push", false},
		{"git push", `echo "C:\Program Files\Git\cmd\git.exe" push`, false},
		{"git push", `git commit -m "docs/git push"`, false},
	} {
		rules := []PermissionRule{{Tool: "Bash", Pattern: tc.pattern, Action: "deny", Scope: "all", Source: UserRule}}
		if _, got := blockedBy(rules, "/w", tc.command, nil, true); got != tc.want {
			t.Errorf("%q against %q = %v, want %v", tc.pattern, tc.command, got, tc.want)
		}
	}
}

func TestFileRulesIgnoreCaseOnWindows(t *testing.T) {
	for _, tc := range []struct {
		pattern, path string
		want          bool
	}{
		{".env", ".ENV", true},
		{".Env", "apps/api/.env", true},
		{"migrations/", "Migrations/001.sql", true},
		{"infra/**", "INFRA/prod/main.tf", true},
		{".env", ".environment", false},
	} {
		rules := []PermissionRule{{Tool: "Write", Pattern: tc.pattern, Action: "deny", Scope: "all", Source: UserRule}}
		if _, got := blockedBy(rules, "/w", "", []string{tc.path}, true); got != tc.want {
			t.Errorf("%q against %q = %v, want %v", tc.pattern, tc.path, got, tc.want)
		}
	}
}

func TestRulesKeepCaseOutsideWindows(t *testing.T) {
	command := []PermissionRule{{Tool: "Bash", Pattern: "git push", Action: "deny", Scope: "all", Source: UserRule}}
	for _, value := range []string{"GIT push", "git.exe push", `"/opt/my tools/git" push`} {
		if _, got := blockedBy(command, "/w", value, nil, false); got {
			t.Errorf("%q was blocked", value)
		}
	}
	file := []PermissionRule{{Tool: "Write", Pattern: ".env", Action: "deny", Scope: "all", Source: UserRule}}
	if _, got := blockedBy(file, "/w", "", []string{".ENV"}, false); got {
		t.Error("file rule ignored case")
	}
}
