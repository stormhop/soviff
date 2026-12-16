//go:build !windows

package api

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSettingsCLILinkOwnership(t *testing.T) {
	home := t.TempDir()
	bin := filepath.Join(home, ".local", "bin")
	exe := filepath.Join(home, "Soviff")
	call := func(route string) (map[string]any, error) {
		return settingsCLILink("settings/cli/"+route, exe, home, []string{bin})
	}
	for range 2 {
		state, err := call("register")
		if err != nil || state["installed"] != true || state["inPath"] != true {
			t.Fatalf("register: %v %v", state, err)
		}
	}
	if _, err := call("remove"); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(bin, "soviff")
	if err := os.WriteFile(path, []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := call("register"); err == nil {
		t.Fatal("Replaced existing command")
	}
	if _, err := call("remove"); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "existing" {
		t.Fatal("Foreign command changed")
	}
}
