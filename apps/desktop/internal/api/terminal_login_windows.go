//go:build windows

package api

import (
	"encoding/base64"
	"encoding/json"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func terminalLoginCommand(binary string, args, overrides []string) (string, []string) {
	cmd := provider.Command(binary, args...)
	if cmd.Err == nil {
		binary, args = cmd.Path, cmd.Args[1:]
	}
	payload, _ := json.Marshal(struct {
		Binary    string
		Arguments []string
		Overrides []string
	}{Binary: binary, Arguments: args, Overrides: overrides})
	encoded := base64.StdEncoding.EncodeToString(payload)
	script := "$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + encoded + "'))|ConvertFrom-Json; foreach($e in $p.Overrides){$i=$e.IndexOf('=');if($i -gt 0){[Environment]::SetEnvironmentVariable($e.Substring(0,$i),$e.Substring($i+1),'Process')}}; $a=@($p.Arguments); & $p.Binary @a"
	return "powershell.exe", []string{"-NoLogo", "-NoProfile", "-NoExit", "-Command", script}
}

func loginCommandText(binary string, args, overrides []string) string {
	_, wrapped := terminalLoginCommand(binary, args, overrides)
	return "powershell.exe -NoProfile -Command '" + strings.ReplaceAll(wrapped[len(wrapped)-1], "'", "''") + "'"
}
