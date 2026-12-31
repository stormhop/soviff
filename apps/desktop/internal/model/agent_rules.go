package model

import (
	"path"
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
var programExtension = regexp.MustCompile(`\.(?:exe|com|bat|cmd|ps1)$`)
var shellQuotes = strings.NewReplacer(`"`, "", "'", "")
var shellKeywords = []string{"if", "then", "else", "elif", "do", "while", "until", "!", "{"}
var commandWrappers = []string{"sudo", "doas", "command", "builtin", "env", "exec", "eval", "nohup", "time", "timeout", "gtimeout", "nice", "caffeinate", "stdbuf", "setsid", "xargs", "sh", "bash", "zsh", "dash", "cmd", "powershell", "pwsh", "iex", "invoke-expression"}

func (r PermissionRule) appliesTo(provider string, projects []string) bool {
	if r.Source != UserRule || r.Action != "deny" || r.Pattern == "" || (r.Provider != "" && r.Provider != provider) {
		return false
	}
	return r.Scope != "project" || slices.ContainsFunc(projects, func(project string) bool {
		return project != "" && filepath.Clean(project) == filepath.Clean(r.Project)
	})
}

func (r PermissionRule) InFolder(folder string) PermissionRule {
	pattern := strings.TrimPrefix(strings.TrimSpace(filepath.ToSlash(r.Pattern)), "./")
	if r.Tool == "Bash" || strings.HasPrefix(pattern, "/") {
		return r
	}
	if !strings.Contains(strings.TrimSuffix(pattern, "/"), "/") {
		pattern = "**/" + pattern
	}
	r.Pattern = strings.TrimSuffix(filepath.ToSlash(folder), "/") + "/" + pattern
	return r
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
	return blockedBy(rules, workspace, command, paths, runtime.GOOS)
}

func blockedBy(rules []PermissionRule, workspace, command string, paths []string, goos string) (PermissionRule, bool) {
	for _, rule := range rules {
		if rule.Tool == "Bash" {
			if command != "" && commandMatches(rule.Pattern, command, goos) {
				return rule, true
			}
			continue
		}
		for _, path := range paths {
			if pathMatches(rule.Pattern, workspace, path, goos) {
				return rule, true
			}
		}
	}
	return PermissionRule{}, false
}

func HasFileRule(rules []PermissionRule) bool {
	return slices.ContainsFunc(rules, func(rule PermissionRule) bool { return rule.Tool != "Bash" })
}

func ignoresCase(goos string) bool { return goos == "darwin" || goos == "windows" }

func commandMatches(pattern, command, goos string) bool {
	words := strings.Fields(pattern)
	if len(words) == 0 {
		return false
	}
	if ignoresCase(goos) {
		words[0] = strings.ToLower(words[0])
	}
	if goos == "windows" && !strings.Contains(words[0], "*") {
		words[0] = programExtension.ReplaceAllString(words[0], "")
	}
	return commandWordsMatch(words, command, goos)
}

func commandWordsMatch(words []string, command, goos string) bool {
	command = lineContinuation.ReplaceAllString(command, " ")
	var parts [][]string
	for _, part := range commandSeparator.Split(command, -1) {
		parts = append(parts, strings.Fields(part))
	}
	parts = append(parts, shellFields(command, true)...)
	if goos == "windows" {
		parts = append(parts, shellFields(command, false)...)
		if strings.Contains(command, `""`) {
			parts = append(parts, shellFields(strings.ReplaceAll(command, `""`, `"`), false)...)
		}
	}
	return slices.ContainsFunc(parts, func(fields []string) bool { return fieldsMatch(words, fields, goos) })
}

func shellFields(command string, escapes bool) [][]string {
	var parts [][]string
	var fields []string
	var field strings.Builder
	var quote byte
	started := false
	endField := func() {
		if started {
			fields = append(fields, field.String())
			field.Reset()
			started = false
		}
	}
	for i := 0; i < len(command); i++ {
		c := command[i]
		switch {
		case escapes && c == '\\' && quote != '\'' && i+1 < len(command) && strings.IndexByte(" \t()\"'\\;&|$`", command[i+1]) >= 0:
			i++
			field.WriteByte(command[i])
			started = true
		case quote != 0:
			if c == quote {
				quote = 0
			} else {
				field.WriteByte(c)
			}
		case c == '"' || c == '\'':
			quote = c
			started = true
		case c == ' ' || c == '\t' || c == '\r':
			endField()
		case strings.IndexByte(";|&\n()`", c) >= 0:
			endField()
			parts = append(parts, fields)
			fields = nil
		default:
			field.WriteByte(c)
			started = true
		}
	}
	endField()
	return append(parts, fields)
}

func programNames(field, goos string) []string {
	if ignoresCase(goos) {
		field = strings.ToLower(field)
	}
	if goos != "windows" {
		return []string{path.Base(field)}
	}
	name := strings.TrimRight(field, `\/`)
	name = name[strings.LastIndexAny(name, `\/:`)+1:]
	short := programExtension.ReplaceAllString(name, "")
	if short == name {
		return []string{name}
	}
	return []string{short, name}
}

func fieldsMatch(words, raw []string, goos string) bool {
	fields := make([]string, len(raw))
	for i, field := range raw {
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
		names := programNames(fields[start], goos)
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
			wrapped := []int{}
			if name == "cmd" {
				if next := start + 1 + cmdOptions(fields[start+1:]); next < len(fields) {
					wrapped = append(wrapped, next)
				}
			} else {
				wrapped = wrappedStarts(fields, start+1)
			}
			for _, i := range wrapped {
				if strings.ContainsAny(raw[i], " \t\n") && commandWordsMatch(words, raw[i], goos) {
					return true
				}
			}
			starts = append(starts, wrapped...)
		}
	}
	return false
}

func cmdOptions(fields []string) int {
	for i, field := range fields {
		if !strings.HasPrefix(field, "/") {
			return i
		}
	}
	return len(fields)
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

func pathMatches(pattern, workspace, path, goos string) bool {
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
	matcher := globRegexp(pattern, false, ignoresCase(goos))
	return matcher.MatchString(path) || goos == "windows" && matcher.MatchString(windowsFilePath(path))
}

func windowsFilePath(path string) string {
	parts := strings.Split(path, "/")
	for i, part := range parts {
		if i == 0 && len(part) == 2 && part[1] == ':' {
			continue
		}
		name, _, _ := strings.Cut(part, ":")
		if name = strings.TrimRight(name, ". "); name != "" {
			parts[i] = name
		}
	}
	return strings.Join(parts, "/")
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
