package accounts

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
)

func TestProfileSelection(t *testing.T) {
	for _, kind := range []string{"claude", "codex"} {
		root := t.TempDir()
		c := Catalog{Active: map[string]string{}}
		a, err := c.Add(root, kind, "Test", true)
		if err != nil {
			t.Fatal(err)
		}
		path, key, _ := Path(root, kind, a.ID)
		base := []string{"PATH=/bin", key + "=/system"}
		env, _, _ := c.Environment(root, kind, base)
		if !slices.Equal(env, base) {
			t.Fatal(env)
		}
		c.Active[kind] = a.ID
		env, id, err := c.Environment(root, kind, base)
		if err != nil || id != a.ID || !slices.Equal(env, []string{"PATH=/bin", key + "=" + path}) {
			t.Fatal(env, id, err)
		}
		if kind == "codex" {
			link, err := os.Readlink(filepath.Join(path, "sessions"))
			if err != nil || link != filepath.Join(root, "codex-history", "sessions") {
				t.Fatal(link, err)
			}
		}
	}
}

func TestHistoryTogglePreservesPrivateFiles(t *testing.T) {
	root := t.TempDir()
	c := Catalog{}
	a, err := c.Add(root, "codex", "Test", false)
	if err != nil {
		t.Fatal(err)
	}
	path, _, _ := Path(root, "codex", a.ID)
	sessions := filepath.Join(path, "sessions")
	if err = os.Mkdir(sessions, 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(sessions, "private"), []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, share := range []bool{true, true, false, false} {
		if err = ConfigureHistory(root, a.ID, share); err != nil {
			t.Fatal(err)
		}
	}
	data, err := os.ReadFile(filepath.Join(sessions, "private"))
	if err != nil || string(data) != "original" {
		t.Fatal(string(data), err)
	}
}

func TestPrintEnvironment(t *testing.T) {
	key := os.Getenv("SOVIFF_TEST_PRINT_ENV")
	if key == "" {
		return
	}
	_, _ = os.Stdout.WriteString(os.Getenv(key) + "\n")
	os.Exit(0)
}

func TestSelectedHomeReachesChildProcess(t *testing.T) {
	root := t.TempDir()
	for _, kind := range []string{"codex", "claude", "antigravity"} {
		c := Catalog{Active: map[string]string{}}
		profile, err := c.Add(root, kind, "Local", true)
		if err != nil {
			t.Fatal(err)
		}
		c.Active[kind] = profile.ID
		path, key, _ := Path(root, kind, profile.ID)
		env, _, err := c.Environment(root, kind, os.Environ())
		if err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command(os.Args[0], "-test.run=^TestPrintEnvironment$")
		cmd.Env = append(env, "SOVIFF_TEST_PRINT_ENV="+key)
		out, err := cmd.Output()
		if err != nil || string(out) != path+"\n" {
			t.Fatal(string(out), err)
		}
	}
}
