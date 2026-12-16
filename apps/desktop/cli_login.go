//go:build !windows

package main

import (
	"context"
	"errors"
	"os/exec"
	"time"
)

const terminalLoginScript = `on run argv
	set loginCommand to ""
	repeat with argument in argv
		set loginCommand to loginCommand & " " & quoted form of (contents of argument)
	end repeat
	tell application id "com.apple.Terminal"
		activate
		do script loginCommand
	end tell
end run`

func openCLILogin(ctx context.Context, binary string, args []string) error {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	command := append([]string{"-e", terminalLoginScript, "--", binary}, args...)
	if err := exec.CommandContext(ctx, "/usr/bin/osascript", command...).Run(); err != nil {
		return errors.New("Could not open Terminal. Copy the sign-in command and run it in a terminal")
	}
	return nil
}
