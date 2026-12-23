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
		{"git push", "cmd /c git push", true},
		{"git push", "cmd.exe /d /s /c \"git push\"", true},
		{"git push", "cmd //c git push", true},
		{"git push", `cmd /c ""C:\Program Files\Git\cmd\git.exe" push"`, true},
		{"git push", "powershell -Command git push", true},
		{"git push", `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "& 'C:\Program Files\Git\cmd\git.exe' push"`, true},
		{"git push", `pwsh -c "git push"`, true},
		{"git push", `git -C "C:\my repo" push`, true},
		{"git push", `git -C "C:\my repo\" push`, true},
		{"git push", "cmd /c echo git push", false},
		{"git push", `powershell -Command "git commit -m 'git push later'"`, false},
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
		if _, got := blockedBy(rules, "/w", tc.command, nil, "windows"); got != tc.want {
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
		{".env", ".env.", true},
		{".env", ".env ", true},
		{".env", ".env::$DATA", true},
		{".env", "apps/.env:notes", true},
		{"migrations/", "migrations./001.sql", true},
		{"C:/keys/**", "c:/keys/id", true},
		{"secret", "../other/secret.", true},
		{".env", ".environment", false},
		{".env", ".env.example", false},
	} {
		rules := []PermissionRule{{Tool: "Write", Pattern: tc.pattern, Action: "deny", Scope: "all", Source: UserRule}}
		if _, got := blockedBy(rules, "/w", "", []string{tc.path}, "windows"); got != tc.want {
			t.Errorf("%q against %q = %v, want %v", tc.pattern, tc.path, got, tc.want)
		}
	}
}

func TestRulesFollowPlatformCase(t *testing.T) {
	command := []PermissionRule{{Tool: "Bash", Pattern: "git push", Action: "deny", Scope: "all", Source: UserRule}}
	file := []PermissionRule{{Tool: "Write", Pattern: ".env", Action: "deny", Scope: "all", Source: UserRule}}
	for goos, want := range map[string]bool{"darwin": true, "linux": false} {
		for _, value := range []string{"GIT push", "/usr/bin/Git push", "BASH -c 'git push'"} {
			if _, got := blockedBy(command, "/w", value, nil, goos); got != want {
				t.Errorf("%s: %q blocked = %v, want %v", goos, value, got, want)
			}
		}
		if _, got := blockedBy(file, "/w", "", []string{"apps/.ENV"}, goos); got != want {
			t.Errorf("%s: file rule = %v, want %v", goos, got, want)
		}
		for _, value := range []string{"git.exe push", "git PUSH"} {
			if _, got := blockedBy(command, "/w", value, nil, goos); got {
				t.Errorf("%s: %q was blocked", goos, value)
			}
		}
		for _, value := range []string{".env.", ".env:notes"} {
			if _, got := blockedBy(file, "/w", "", []string{value}, goos); got {
				t.Errorf("%s: %q was blocked", goos, value)
			}
		}
	}
}

func TestCommandRulesReadQuotedArguments(t *testing.T) {
	rules := []PermissionRule{{Tool: "Bash", Pattern: "git push", Action: "deny", Scope: "all", Source: UserRule}}
	for command, want := range map[string]bool{
		`"/opt/my tools/git" push`:                     true,
		`/opt/my\ tools/git push`:                      true,
		`git -C "/my repo" push`:                       true,
		`git -C '/my repo' -c "user.name=A B" push`:    true,
		`git -C /my\ repo push`:                        true,
		`cd /x && git -C "/my (old) repo" push`:        true,
		`bash -c "git -C '/my repo' push"`:             true,
		`bash -c "git -C \"/my repo\" push"`:           true,
		`sudo "/opt/my tools/git" push`:                true,
		`GIT_SSH_COMMAND="ssh -i key" git push`:        true,
		`echo "$(git push)"`:                           true,
		`git -C "/my repo" pull`:                       false,
		`git commit -m "git push later"`:               false,
		`git -C "/my repo" commit -m "git push later"`: false,
		`bash -c "git commit -m 'git push later'"`:     false,
		`echo "/opt/my tools/git" push`:                false,
		`git log --grep "push" -- "docs/git push.md"`:  false,
	} {
		for _, goos := range []string{"darwin", "linux", "windows"} {
			if _, got := blockedBy(rules, "/w", command, nil, goos); got != want {
				t.Errorf("%s: %q blocked = %v, want %v", goos, command, got, want)
			}
		}
	}
}
