package workspaces

import (
	"path/filepath"
	"regexp"
	"strings"
)

var shortOptions = regexp.MustCompile(`^[-+][abefhkmnptuvxBCHP]+$`)
var namedOption = regexp.MustCompile(`^[-+][abefhkmnptuvxBCHP]*o$`)
var optionName = regexp.MustCompile(`^[a-z_]+$`)

func BashScript(script string) string {
	script = strings.ReplaceAll(script, "\r\n", "\n")
	line, body, _ := strings.Cut(script, "\n")
	line = strings.TrimSpace(line)
	if !strings.HasPrefix(line, "#!") {
		return script
	}
	tokens := strings.Fields(strings.TrimPrefix(line, "#!"))
	for len(tokens) > 0 {
		token := filepath.Base(tokens[0])
		tokens = tokens[1:]
		if token != "env" && !strings.HasPrefix(token, "-") {
			break
		}
	}
	var options []string
	for i := 0; i < len(tokens); i++ {
		if shortOptions.MatchString(tokens[i]) {
			options = append(options, tokens[i])
		} else if namedOption.MatchString(tokens[i]) && i+1 < len(tokens) && optionName.MatchString(tokens[i+1]) {
			options = append(options, tokens[i], tokens[i+1])
			i++
		}
	}
	if len(options) == 0 {
		return body
	}
	return "set " + strings.Join(options, " ") + "\n" + body
}
