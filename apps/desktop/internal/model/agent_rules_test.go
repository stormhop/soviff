package model

import (
	"path/filepath"
	"testing"
)

func absolutePath(t *testing.T, path string) string {
	t.Helper()
	path, err := filepath.Abs(path)
	if err != nil {
		t.Fatal(err)
	}
	return path
}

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
		workspace, path := absolutePath(t, "/w"), absolutePath(t, tc.path)
		pattern := tc.pattern
		if pattern[0] == '/' {
			pattern = absolutePath(t, pattern)
		}
		rules := []PermissionRule{{Tool: "Write", Pattern: pattern, Action: "deny", Scope: "all", Source: UserRule}}
		if _, got := BlockedBy(rules, workspace, "", []string{filepath.Join(workspace, "ok.txt"), path}); got != tc.want {
			t.Errorf("%q against %q = %v, want %v", tc.pattern, tc.path, got, tc.want)
		}
	}
	settings := PermissionSettings{Rules: []PermissionRule{{Tool: "Bash", Pattern: "x", Action: "deny", Scope: "project", Project: "/a", Source: UserRule}}}
	if len(settings.UserRules("codex", "/b")) != 0 || len(settings.UserRules("codex", "/b", "/a")) != 1 {
		t.Error("project scope was not applied")
	}
}

func TestCommandRulesSeeThroughWrappers(t *testing.T) {
	rules := []PermissionRule{{Tool: "Bash", Pattern: "git push", Action: "deny", Scope: "all", Source: UserRule}}
	for command, want := range map[string]bool{
		"sudo -u me git push":               true,
		"env -i git push":                   true,
		"env A=1 git push":                  true,
		"timeout -s KILL 5 git push":        true,
		"sudo timeout 5 git push":           true,
		"xargs -n 1 git push":               true,
		"git \\\n push":                     true,
		"if true; then git push; fi":        true,
		"{ git push; }":                     true,
		"! git push":                        true,
		"eval 'git push'":                   true,
		"bash -c $'git push'":               true,
		"/bin/bash --norc -c 'git push'":    true,
		"bash -c \"bash -c 'git push'\"":    true,
		"bash -lc 'cd app && git push'":     true,
		"g\"i\"t push":                      true,
		"\\git push":                        true,
		"find . -name x -exec git push \\;": true,
		"echo git push":                     false,
		"git commit -m 'git push'":          false,
		"sudo apt install git push":         false,
		"grep -r 'git push' .":              false,
		"sudo":                              false,
	} {
		if _, got := BlockedBy(rules, "/w", command, nil); got != want {
			t.Errorf("%q blocked = %v, want %v", command, got, want)
		}
	}
}

func TestMatchAllNeedsEveryTarget(t *testing.T) {
	workspace, other := absolutePath(t, "/w"), absolutePath(t, "/other")
	first, second := filepath.Join(workspace, "a.go"), filepath.Join(workspace, "b.go")
	allow := func(pattern string) PermissionRule {
		return PermissionRule{Tool: "Write", Pattern: pattern, Action: "allow", Scope: "project", Project: workspace, Source: "always"}
	}
	settings := PermissionSettings{Rules: []PermissionRule{allow("a.go"), allow("b.go")}}
	for _, tc := range []struct {
		targets []string
		want    string
	}{{[]string{first}, "allow"}, {[]string{"a.go", second}, "allow"}, {[]string{"a.go", "c.go"}, ""}, {nil, ""}} {
		if action, _, _ := settings.MatchAll("acp", "Write", tc.targets, other, workspace); action != tc.want {
			t.Errorf("%v = %q, want %q", tc.targets, action, tc.want)
		}
	}
	settings.Rules = append(settings.Rules, PermissionRule{Tool: "Write", Pattern: "c.go", Action: "deny", Scope: "all"})
	if action, _, _ := settings.MatchAll("acp", "Write", []string{"a.go", "c.go"}, workspace); action != "deny" {
		t.Errorf("a denied file was not enforced: %q", action)
	}
}
