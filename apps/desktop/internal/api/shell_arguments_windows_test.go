package api

import (
	"slices"
	"testing"
)

func TestTerminalShellArgumentsPreserveWindowsPath(t *testing.T) {
	args, err := terminalShellArguments(`-NoLogo -File "C:\Мой проект\profile.ps1"`)
	if err != nil || !slices.Equal(args, []string{"-NoLogo", "-File", `C:\Мой проект\profile.ps1`}) {
		t.Fatal(args, err)
	}
}
