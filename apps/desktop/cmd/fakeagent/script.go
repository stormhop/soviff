package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

func scriptCLI(args []string) bool {
	exe, err := os.Executable()
	if err != nil {
		return false
	}
	base := strings.TrimSuffix(exe, ".exe")
	data, err := os.ReadFile(base + ".sh")
	if err != nil {
		return false
	}
	header, body, _ := strings.Cut(string(data), "\n")
	shell, ok := strings.CutPrefix(header, "#!")
	if !ok {
		return false
	}
	var script strings.Builder
	script.WriteString("set --")
	for _, arg := range args {
		script.WriteString(" '" + strings.ReplaceAll(arg, "'", `'\''`) + "'")
	}
	script.WriteString("\n" + body)
	path := fmt.Sprintf("%s.%d.run", base, os.Getpid())
	if err = os.WriteFile(path, []byte(script.String()), 0600); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	cmd := exec.Command(shell, "--noprofile", "--norc", strings.ReplaceAll(path, `\`, "/"))
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	err = cmd.Run()
	_ = os.Remove(path)
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		os.Exit(exit.ExitCode())
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	return true
}
