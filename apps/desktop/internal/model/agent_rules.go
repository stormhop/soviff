package model

import (
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const UserRule = "user"

var commandSeparator = regexp.MustCompile("&&|\\|\\||[;|&\\n()`]|\\$\\(")
var environmentAssignment = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)
var nestedShell = regexp.MustCompile(`(?s)\b(?:ba|z|da)?sh\s+-[a-z]*c\s+(?:"((?:[^"\\]|\\.)*)"|'([^']*)')`)

func (r PermissionRule) appliesTo(provider string, projects []string) bool {
	if r.Source != UserRule || r.Action != "deny" || r.Pattern == "" || (r.Provider != "" && r.Provider != provider) {
		return false
	}
	return r.Scope != "project" || slices.ContainsFunc(projects, func(project string) bool {
		return project != "" && filepath.Clean(project) == filepath.Clean(r.Project)
	})
}

func (p PermissionSettings) UserRules(provider string, projects ...string) []PermissionRule {
	var rules []PermissionRule
	for _, rule := range p.Rules {
		if rule.appliesTo(provider, projects) {
			rules = append(rules, rule)
		}
	}
	return rules
}

func BlockedBy(rules []PermissionRule, workspace, command string, paths []string) (PermissionRule, bool) {
	for _, rule := range rules {
		if rule.Tool == "Bash" {
			if command != "" && commandMatches(rule.Pattern, command) {
				return rule, true
			}
			continue
		}
		for _, path := range paths {
			if pathMatches(rule.Pattern, workspace, path) {
				return rule, true
			}
		}
	}
	return PermissionRule{}, false
}

func commandMatches(pattern, command string) bool {
	words := strings.Fields(pattern)
	if len(words) == 0 {
		return false
	}
	for _, nested := range nestedShell.FindAllStringSubmatch(command, -1) {
		if commandMatches(pattern, nested[1]+nested[2]) {
			return true
		}
	}
	for _, part := range commandSeparator.Split(command, -1) {
		fields := strings.Fields(part)
		for i, field := range fields {
			fields[i] = strings.Trim(field, `"'`)
		}
		for len(fields) > 0 && (environmentAssignment.MatchString(fields[0]) || slices.Contains([]string{"sudo", "command", "env", "exec", "nohup", "time"}, fields[0])) {
			fields = fields[1:]
		}
		if len(fields) == 0 {
			continue
		}
		fields[0] = filepath.Base(fields[0])
		if fields[0] == "git" {
			fields = withoutGitOptions(fields)
		}
		if wordsMatch(words, fields) {
			return true
		}
	}
	return false
}

func withoutGitOptions(fields []string) []string {
	rest := fields[1:]
	for len(rest) > 0 && strings.HasPrefix(rest[0], "-") {
		skip := 1
		if slices.Contains([]string{"-C", "-c", "--git-dir", "--work-tree"}, rest[0]) {
			skip = 2
		}
		rest = rest[min(skip, len(rest)):]
	}
	return append([]string{"git"}, rest...)
}

func wordsMatch(pattern, fields []string) bool {
	if len(fields) < len(pattern) {
		return len(pattern) == len(fields)+1 && pattern[len(pattern)-1] == "*" && wordsMatch(pattern[:len(pattern)-1], fields)
	}
	for i, word := range pattern {
		if !globRegexp(word, true).MatchString(fields[i]) {
			return false
		}
	}
	return true
}

func pathMatches(pattern, workspace, path string) bool {
	pattern = strings.TrimPrefix(filepath.ToSlash(pattern), "./")
	if filepath.IsAbs(path) {
		if relative, err := filepath.Rel(workspace, path); err == nil && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
			path = relative
		}
	}
	path = filepath.ToSlash(filepath.Clean(path))
	pattern = strings.TrimSuffix(pattern, "/")
	if !strings.Contains(pattern, "/") {
		pattern = "**/" + pattern
	}
	return globRegexp(pattern, false).MatchString(path)
}

func globRegexp(pattern string, anything bool) *regexp.Regexp {
	var out strings.Builder
	out.WriteString("^")
	for i := 0; i < len(pattern); i++ {
		switch {
		case strings.HasPrefix(pattern[i:], "**/"):
			out.WriteString("(?:.*/)?")
			i += 2
		case strings.HasPrefix(pattern[i:], "**"):
			out.WriteString(".*")
			i++
		case pattern[i] == '*' && anything:
			out.WriteString(".*")
		case pattern[i] == '*':
			out.WriteString("[^/]*")
		default:
			out.WriteString(regexp.QuoteMeta(pattern[i : i+1]))
		}
	}
	if !anything {
		out.WriteString("(?:/.*)?")
	}
	out.WriteString("$")
	return regexp.MustCompile("(?s)" + out.String())
}
