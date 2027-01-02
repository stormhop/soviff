package main

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

const desktopDir = "../../.."

func readIcon(t *testing.T) []byte {
	t.Helper()
	ico, err := os.ReadFile(filepath.Join(desktopDir, iconPath))
	if err != nil {
		t.Fatal(err)
	}
	return ico
}

func TestCommittedObjectsMatchIcon(t *testing.T) {
	ico := readIcon(t)
	for name, arch := range objects {
		want, err := buildObject(ico, arch)
		if err != nil {
			t.Fatal(err)
		}
		got, err := os.ReadFile(filepath.Join(desktopDir, name))
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, want) {
			t.Errorf("%s is out of date, run make windows-icon", name)
		}
	}
}

func TestIconCoversWindowsScaling(t *testing.T) {
	ico := readIcon(t)
	sizes := map[int]bool{}
	for i := range int(ico[4]) {
		size := int(ico[6+16*i])
		if size == 0 {
			size = 256
		}
		sizes[size] = true
	}
	for _, size := range []int{16, 20, 24, 32, 40, 48, 64, 128, 256} {
		if !sizes[size] {
			t.Errorf("icon.ico has no %d px image", size)
		}
	}
}

func TestExecutableCarriesIcon(t *testing.T) {
	ico := readIcon(t)
	for _, arch := range []string{"amd64", "arm64"} {
		for _, embedded := range []bool{true, false} {
			dir := t.TempDir()
			files := map[string][]byte{
				"go.mod":  []byte("module icon\n\ngo 1.26\n"),
				"main.go": []byte("package main\n\nfunc main() {}\n"),
			}
			if embedded {
				name := "rsrc_windows_" + arch + ".syso"
				object, err := os.ReadFile(filepath.Join(desktopDir, name))
				if err != nil {
					t.Fatal(err)
				}
				files[name] = object
			}
			for name, data := range files {
				if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
					t.Fatal(err)
				}
			}
			build := exec.Command("go", "build", "-o", "app.exe", ".")
			build.Dir = dir
			build.Env = append(os.Environ(), "GOOS=windows", "GOARCH="+arch, "CGO_ENABLED=0", "GOWORK=off")
			if out, err := build.CombinedOutput(); err != nil {
				t.Fatalf("build %s: %v\n%s", arch, err, out)
			}
			exe, err := os.ReadFile(filepath.Join(dir, "app.exe"))
			if err != nil {
				t.Fatal(err)
			}
			err = checkExecutable(bytes.NewReader(exe), ico)
			if embedded && err != nil {
				t.Errorf("%s: %v", arch, err)
			}
			if !embedded && err == nil {
				t.Errorf("%s: executable without resources passed the check", arch)
			}
		}
	}
}
