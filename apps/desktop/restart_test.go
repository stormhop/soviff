package main

import (
	"strings"
	"testing"
)

func TestRelaunchCommandForMacAppBundle(t *testing.T) {
	name, args := relaunchCommand("darwin", "/Applications/Hunklo.app/Contents/MacOS/hunklo-desktop", []string{"--flag"}, 4242)
	if name != "sh" {
		t.Fatalf("command = %q, want sh", name)
	}
	if len(args) != 5 {
		t.Fatalf("args = %q, want 5 elements", args)
	}
	if !strings.Contains(args[1], `open -n "$1"`) {
		t.Fatalf("script = %q, want open -n", args[1])
	}
	if args[3] != "4242" || args[4] != "/Applications/Hunklo.app" {
		t.Fatalf("args = %q", args)
	}
}

func TestRelaunchCommandForStandaloneBinary(t *testing.T) {
	name, args := relaunchCommand("linux", "/usr/local/bin/hunklo", []string{"/tmp/repo"}, 99)
	if name != "sh" {
		t.Fatalf("command = %q, want sh", name)
	}
	if len(args) != 6 {
		t.Fatalf("args = %q, want 6 elements", args)
	}
	if !strings.Contains(args[1], `exec "$@"`) {
		t.Fatalf("script = %q, want exec", args[1])
	}
	if args[3] != "99" || args[4] != "/usr/local/bin/hunklo" || args[5] != "/tmp/repo" {
		t.Fatalf("args = %q", args)
	}
}
