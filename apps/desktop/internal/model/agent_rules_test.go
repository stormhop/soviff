package model

import "testing"

func TestUserRulesBlockCommandsAndPaths(t *testing.T) {
	command := func(pattern string) []PermissionRule {
		return []PermissionRule{{Tool: "Bash", Pattern: pattern, Action: "deny", Scope: "all", Source: UserRule}}
	}
	for _, tc := range []struct {
		pattern, command string
		want             bool
	}{
		{"git push", "git push", true},
		{"git push", "git push origin feature/x", true},
		{"git push", "cd app && git push --force", true},
		{"git push", "sudo GIT_TRACE=1 git push", true},
		{"git push", "/usr/bin/git -C repo push", true},
		{"git push", `bash -lc "make test; git push"`, true},
		{"git push", "echo $(git push)", true},
		{"git push", "git pull", false},
		{"git push", `git commit -m "git push later"`, false},
		{"git push", "git pushy", false},
		{"rm *", "rm -rf build", true},
		{"npm publish", "npm run publish", false},
		{"kubectl * prod*", "kubectl delete production", true},
	} {
		if _, got := BlockedBy(command(tc.pattern), "/w", tc.command, nil); got != tc.want {
			t.Errorf("%q against %q = %v, want %v", tc.pattern, tc.command, got, tc.want)
		}
	}
	for _, tc := range []struct {
		pattern, path string
		want          bool
	}{
		{".env", "/w/.env", true},
		{".env", "/w/apps/api/.env", true},
		{".env*", "/w/.env.local", true},
		{".env", "/w/.environment", false},
		{"migrations/", "/w/migrations/001.sql", true},
		{"infra/**", "/w/infra/prod/main.tf", true},
		{"infra/*.tf", "/w/infra/prod/main.tf", false},
		{"/etc/hosts", "/etc/hosts", true},
	} {
		rules := []PermissionRule{{Tool: "Write", Pattern: tc.pattern, Action: "deny", Scope: "all", Source: UserRule}}
		if _, got := BlockedBy(rules, "/w", "", []string{"/w/ok.txt", tc.path}); got != tc.want {
			t.Errorf("%q against %q = %v, want %v", tc.pattern, tc.path, got, tc.want)
		}
	}
	settings := PermissionSettings{Rules: []PermissionRule{{Tool: "Bash", Pattern: "x", Action: "deny", Scope: "project", Project: "/a", Source: UserRule}}}
	if len(settings.UserRules("codex", "/b")) != 0 || len(settings.UserRules("codex", "/b", "/a")) != 1 {
		t.Error("project scope was not applied")
	}
}
