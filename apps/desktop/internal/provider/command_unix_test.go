//go:build !windows

package provider

import "testing"

func TestValidateExecutableAcceptsNativeUnixCommands(t *testing.T) {
	if err := ValidateExecutable("/usr/local/bin/codex"); err != nil {
		t.Fatal(err)
	}
}
