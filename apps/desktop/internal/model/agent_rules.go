package model

import (
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
)

const UserRule = "user"

var commandSeparator = regexp.MustCompile("&&|\\|\\||[;|&\\n()`]|\\$\\(")
var environmentAssignment = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)
var lineContinuation = regexp.MustCompile(`\\\r?\n`)
var quotedText = regexp.MustCompile(`"[^"]*"|'[^']*'`)
var quotedProgramPath = regexp.MustCompile(`^[^"';|&<>\n]*[\\/][^\\/\s"']+$`)
var programPathSeparator = regexp.MustCompile("[\\s;|&()`$]")
var escapedPathCharacter = regexp.MustCompile(`\\[ ()]`)
var programExtension = regexp.MustCompile(`\.(?:exe|com|bat|cmd|ps1)$`)
var shellQuotes = strings.NewReplacer(`"`, "", "'", "")
var shellKeywords = []string{"if", "then", "else", "elif", "do", "while", "until", "!", "{"}
var commandWrappers = []string{"sudo", "doas", "command", "builtin", "env", "exec", "eval", "nohup", "time", "timeout", "gtimeout", "nice", "caffeinate", "stdbuf", "setsid", "xargs", "sh", "bash", "zsh", "dash"}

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
	return blockedBy(rules, workspace, command, paths, runtime.GOOS == "windows")
}

func blockedBy(rules []PermissionRule, workspace, command string, paths []string, windows bool) (PermissionRule, bool) {
	for _, rule := range rules {
		if rule.Tool == "Bash" {
			if command != "" && commandMatches(rule.Pattern, command, windows) {
				return rule, true
			}
			continue
		}
		for _, path := range paths {
			if pathMatches(rule.Pattern, workspace, path, windows) {
				return rule, true
			}
		}
	}
	return PermissionRule{}, false
}

func HasFileRule(rules []PermissionRule) bool {
	return slices.ContainsFunc(rules, func(rule PermissionRule) bool { return rule.Tool != "Bash" })
}

func commandMatches(pattern, command string, windows bool) bool {
	words := strings.Fields(pattern)
	if len(words) == 0 {
		return false
	}
	command = lineContinuation.ReplaceAllString(command, " ")
	commands := []string{command}
	if windows {
		words[0] = strings.ToLower(words[0])
		if !strings.Contains(words[0], "*") {
			words[0] = programExtension.ReplaceAllString(words[0], "")
		}
		unescaped := strings.ReplaceAll(escapedPathCharacter.ReplaceAllString(command, "_"), `\"`, "'")
		commands = append(commands, maskProgramPaths(command), unescaped, maskProgramPaths(unescaped))
	}
	for _, command := range commands {
		for _, part := range commandSeparator.Split(command, -1) {
			if fieldsMatch(words, strings.Fields(part), windows) {
				return true
			}
		}
	}
	return false
}

func maskProgramPaths(command string) string {
	return quotedText.ReplaceAllStringFunc(command, func(text string) string {
		quote, inner := text[:1], text[1:len(text)-1]
		if quotedProgramPath.MatchString(inner) {
			return quote + programPathSeparator.ReplaceAllString(inner, "_") + quote
		}
		return quote + maskProgramPaths(inner) + quote
	})
}

func programNames(field string, windows bool) []string {
	if !windows {
		return []string{filepath.Base(field)}
	}
	name := strings.TrimRight(strings.ToLower(field), `\/`)
	name = name[strings.LastIndexAny(name, `\/:`)+1:]
	short := programExtension.ReplaceAllString(name, "")
	if short == name {
		return []string{name}
	}
	return []string{short, name}
}

func fieldsMatch(words, fields []string, windows bool) bool {
	for i, field := range fields {
		fields[i] = strings.TrimLeft(shellQuotes.Replace(field), `$\`)
	}
	starts := []int{0}
	seen := make([]bool, len(fields))
	for len(starts) > 0 {
		start := starts[len(starts)-1]
		starts = starts[:len(starts)-1]
		for start < len(fields) && (fields[start] == "" || environmentAssignment.MatchString(fields[start]) || slices.Contains(shellKeywords, fields[start])) {
			start++
		}
		if start >= len(fields) || seen[start] {
			continue
		}
		seen[start] = true
		names := programNames(fields[start], windows)
		name := names[0]
		arguments := fields[start+1:]
		if name == "git" {
			arguments = withoutGitOptions(arguments)
		}
		for _, candidate := range names {
			if wordsMatch(words, append([]string{candidate}, arguments...)) {
				return true
			}
		}
		if name == "find" {
			for i := start + 1; i < len(fields); i++ {
				if slices.Contains([]string{"-exec", "-execdir", "-ok", "-okdir"}, fields[i]) {
					starts = append(starts, i+1)
				}
			}
		}
		if slices.Contains(commandWrappers, name) {
			starts = append(starts, wrappedStarts(fields, start+1)...)
		}
	}
	return false
}

func wrappedStarts(fields []string, start int) []int {
	var starts []int
	for i := start; i < len(fields); i++ {
		starts = append(starts, i)
		option := strings.HasPrefix(fields[i], "-")
		optionValue := i > start && strings.HasPrefix(fields[i-1], "-")
		number := fields[i] != "" && fields[i][0] >= '0' && fields[i][0] <= '9'
		if !option && !optionValue && !number && fields[i] != "" && !environmentAssignment.MatchString(fields[i]) {
			break
		}
	}
	return starts
}

func withoutGitOptions(rest []string) []string {
	for len(rest) > 0 && strings.HasPrefix(rest[0], "-") {
		skip := 1
		if slices.Contains([]string{"-C", "-c", "--git-dir", "--work-tree"}, rest[0]) {
			skip = 2
		}
		rest = rest[min(skip, len(rest)):]
	}
	return rest
}

func wordsMatch(pattern, fields []string) bool {
	if len(fields) < len(pattern) {
		return len(pattern) == len(fields)+1 && pattern[len(pattern)-1] == "*" && wordsMatch(pattern[:len(pattern)-1], fields)
	}
	for i, word := range pattern {
		if !globRegexp(word, true, false).MatchString(fields[i]) {
			return false
		}
	}
	return true
}

func pathMatches(pattern, workspace, path string, windows bool) bool {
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
	return globRegexp(pattern, false, windows).MatchString(path)
}

func globRegexp(pattern string, anything, fold bool) *regexp.Regexp {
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
	flags := "(?s)"
	if fold {
		flags = "(?is)"
	}
	return regexp.MustCompile(flags + out.String())
}
