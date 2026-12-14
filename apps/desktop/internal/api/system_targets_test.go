package api

import (
	"os/exec"
	"slices"
	"testing"
)

func TestOpenInTargets(t *testing.T) {
	got := openInTargets("darwin", []string{"dev.zed.Zed", "unknown", "com.apple.finder"}, nil)
	if !slices.Equal(got, []string{"finder", "zed"}) {
		t.Fatalf("macOS apps = %v", got)
	}
	got = openInTargets("linux", nil, func(command string) (string, error) {
		if command == "code" || command == "xdg-open" {
			return "/bin/" + command, nil
		}
		return "", exec.ErrNotFound
	})
	if !slices.Equal(got, []string{"finder", "vscode"}) {
		t.Fatalf("Linux apps = %v", got)
	}
	if got = openInTargets("darwin", nil, nil); got == nil || len(got) != 0 {
		t.Fatalf("expected empty app list, got %#v", got)
	}
}
