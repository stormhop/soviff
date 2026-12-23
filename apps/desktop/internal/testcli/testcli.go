package testcli

import (
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
)

const launcherPackage = "github.com/stormhop/soviff/apps/desktop/cmd/fakeagent"

var launcher = sync.OnceValues(func() (string, error) {
	path := filepath.Join(filepath.Dir(os.Args[0]), "soviff-test-launcher.exe")
	out, err := exec.Command("go", "build", "-ldflags=-s -w", "-o", path, launcherPackage).CombinedOutput()
	if err != nil {
		return "", errors.New(strings.TrimSpace(string(out)) + " " + err.Error())
	}
	return path, nil
})

func Script(t testing.TB, path, script string) string {
	t.Helper()
	if runtime.GOOS != "windows" {
		if err := os.WriteFile(path, []byte(script), 0700); err != nil {
			t.Fatal(err)
		}
		return path
	}
	path = strings.TrimSuffix(path, ".exe")
	_, body, _ := strings.Cut(strings.ReplaceAll(script, "\r\n", "\n"), "\n")
	if err := os.WriteFile(path+".sh", []byte("#!"+gitBash(t)+"\n"+body), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path + ".exe"); err == nil {
		return path + ".exe"
	}
	source, err := launcher()
	if err != nil {
		t.Fatal(err)
	}
	Copy(t, source, path+".exe")
	return path + ".exe"
}

func Placeholder() string {
	if runtime.GOOS != "windows" {
		return "/bin/sh"
	}
	return filepath.Join(os.Getenv("SystemRoot"), "System32", "where.exe")
}

func Copy(t testing.TB, source, target string) {
	t.Helper()
	in, err := os.Open(source)
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	out, err := os.OpenFile(target, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0700)
	if err != nil {
		t.Fatal(err)
	}
	_, err = io.Copy(out, in)
	if err = errors.Join(err, out.Close()); err != nil {
		t.Fatal(err)
	}
}

func GitConfig(m *testing.M) int {
	dir, err := os.MkdirTemp("", "soviff-git-config-")
	if err != nil {
		panic(err)
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "gitconfig")
	config := "[core]\n\tautocrlf = false\n\tlongpaths = true\n[user]\n\tname = Review Tests\n\temail = test@example.invalid\n"
	if err = os.WriteFile(path, []byte(config), 0600); err != nil {
		panic(err)
	}
	if err = os.Setenv("GIT_CONFIG_GLOBAL", path); err != nil {
		panic(err)
	}
	return m.Run()
}

func ShortTempDir() string {
	if runtime.GOOS == "windows" {
		return ""
	}
	return "/tmp"
}

func PortableName(name string) string {
	if runtime.GOOS != "windows" {
		return name
	}
	return strings.NewReplacer(":", "#", "\n", " ", "*", "").Replace(name)
}

func SetHome(t testing.TB, home string) {
	t.Helper()
	t.Setenv("HOME", home)
	if runtime.GOOS == "windows" {
		t.Setenv("USERPROFILE", home)
	}
}

func PrependPath(t testing.TB, dir string) {
	t.Helper()
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
}

func gitBash(t testing.TB) string {
	t.Helper()
	var candidates []string
	if git, err := exec.LookPath("git.exe"); err == nil {
		root := filepath.Dir(filepath.Dir(git))
		candidates = append(candidates, filepath.Join(root, "bin", "bash.exe"), filepath.Join(filepath.Dir(root), "bin", "bash.exe"))
	}
	candidates = append(candidates, filepath.Join(os.Getenv("ProgramFiles"), "Git", "bin", "bash.exe"))
	for _, path := range candidates {
		if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
			return path
		}
	}
	t.Fatal("Git for Windows is required to run test scripts")
	return ""
}
