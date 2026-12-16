package api

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestWorkspacePathContract(t *testing.T) {
	for _, path := range []string{"src/main.go", "docs/Отчёт 1.md", "src/dir/file.ts"} {
		if workspaceRelativePath(path, false) != nil || validateRepoPath(path) != nil {
			t.Errorf("valid path %q", path)
		}
	}
	for _, path := range []string{"", ".", "..", "/a", "a/../b", "x/.GIT/config", "x//y", "a\x00b"} {
		if workspaceRelativePath(path, false) == nil || validateRepoPath(path) == nil {
			t.Errorf("accepted %q", path)
		}
	}
	if runtime.GOOS == "windows" {
		for _, path := range []string{`D:foo`, `a\.git\config`, `src\..\x`, `src\foo. `, `\\server\share`, `x:file`, `src/NUL`} {
			if workspaceRelativePath(path, false) == nil {
				t.Errorf("accepted %q", path)
			}
		}
	}
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "src"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "src", "main.go"), []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	f, err := os.OpenRoot(root)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	rows, err := explorerList(t.Context(), f, "src")
	if err != nil || len(rows) != 1 || rows[0].Path != "src/main.go" {
		t.Fatal(rows, err)
	}
}

func TestDriveAndShareURLs(t *testing.T) {
	for _, tc := range []struct{ host, input, want string }{
		{"", "/C:/work/a.txt", "C:/work/a.txt"}, {"localhost", "/d:/a", "d:/a"}, {"server", "/share/path", "//server/share/path"}, {"", "/Users/a", "/Users/a"},
	} {
		if got := fileURLPath(tc.host, tc.input, true); got != tc.want {
			t.Error(tc, got)
		}
		if got := fileURLPath(tc.host, tc.input, false); got != tc.input {
			t.Error(tc, got)
		}
	}
}

func TestSearchWithoutExternalTools(t *testing.T) {
	dir := t.TempDir()
	for _, folder := range []string{"src/Ввод", ".git", "node_modules"} {
		if err := os.MkdirAll(filepath.Join(dir, folder), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, folder, "Данные.txt"), []byte("alpha\r\nПример text\r\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	got, err := searchFolder(t.Context(), dir, ".", "пример", fileSearchOptions{Include: "**/*.txt"})
	if err != nil || len(got) != 1 || got[0].Path != "src/Ввод/Данные.txt" || got[0].Line != 2 {
		t.Fatal(got, err)
	}
}
