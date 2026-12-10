package provider

import (
	"regexp"
	"strings"
)

type codexCommandAction struct {
	Type  string `json:"type"`
	Path  string `json:"path"`
	Query string `json:"query"`
}

func classifyCodexCommandActions(actions []codexCommandAction) (string, string) {
	class := ""
	target := ""
	for _, action := range actions {
		var next, value string
		switch action.Type {
		case "read":
			next, value = "read", action.Path
		case "search":
			next, value = "search", action.Query
		case "listFiles":
			next, value = "listFiles", action.Path
		default:
			continue
		}
		if class == "" {
			class, target = next, value
			continue
		}
		if class != next {
			return "", ""
		}
		if target != value {
			target = ""
		}
	}
	return class, target
}

var (
	codexShellWrapper = regexp.MustCompile(`^(?:/[^\s'"\\]*/)?(?:ba|z)?sh -l?c (.+)$`)
	codexSingleQuoted = regexp.MustCompile(`^'[^']*'(?:\\''[^']*')*$`)
	codexBareWord     = regexp.MustCompile(`^[A-Za-z0-9_./:=@%+,-]+$`)
)

func unwrapCodexShell(command string) string {
	m := codexShellWrapper.FindStringSubmatch(command)
	if m == nil {
		return command
	}
	body := m[1]
	switch {
	case codexSingleQuoted.MatchString(body):
		return strings.ReplaceAll(body[1:len(body)-1], `'\''`, `'`)
	case codexBareWord.MatchString(body):
		return body
	}
	return command
}
