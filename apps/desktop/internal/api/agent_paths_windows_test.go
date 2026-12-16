package api

import (
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsAgentLookup(t *testing.T) {
	home := t.TempDir()
	t.Setenv("USERPROFILE", home)
	t.Setenv("LOCALAPPDATA", home)
	t.Setenv("PATH", t.TempDir())
	t.Setenv("PATHEXT", ".EXE;.CMD")
	for _, tc := range []struct{ name, dir string }{{"agy", "agy/bin"}, {"claude", ".local/bin"}, {"codex", "Путь с пробелами"}} {
		dir := filepath.Join(home, tc.dir)
		binary := filepath.Join(dir, tc.name+".exe")
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(binary, nil, 0600); err != nil {
			t.Fatal(err)
		}
		p := Provider{Kind: tc.name, Binary: tc.name}
		if tc.name == "codex" {
			p.Env = map[string]string{"Path": dir}
		}
		if got, err := platformAgentPath(p); err != nil || !sameFileName(got, binary) {
			t.Fatalf("%s: %v", got, err)
		}
		p.Binary = filepath.Join("%USERPROFILE%", tc.dir, tc.name+".exe")
		if got, err := platformAgentPath(p); err != nil || !sameFileName(got, binary) {
			t.Fatalf("%s: %v", got, err)
		}
		p.Binary = filepath.Join(home, "missing", tc.name+".exe")
		if _, err := platformAgentPath(p); err == nil {
			t.Fatal("replaced a missing manual path")
		}
	}
}
func sameFileName(first, second string) bool {
	a, err := os.Stat(first)
	if err != nil {
		return false
	}
	b, err := os.Stat(second)
	return err == nil && os.SameFile(a, b)
}
