package api

import (
	"archive/zip"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsUpdateRejectsIncompletePairs(t *testing.T) {
	for _, names := range [][]string{{"soviff.exe"}, {"../soviff.exe", "soviff-desktop.exe"}, {"soviff.exe", "soviff.exe"}, {"soviff.exe", "soviff-desktop.exe"}} {
		folder := t.TempDir()
		file, err := os.CreateTemp(folder, "release-*.zip")
		if err != nil {
			t.Fatal(err)
		}
		z := zip.NewWriter(file)
		for _, name := range names {
			w, e := z.Create(name)
			if e != nil {
				t.Fatal(e)
			}
			if _, e = w.Write([]byte("binary")); e != nil {
				t.Fatal(e)
			}
		}
		if err = z.Close(); err != nil {
			t.Fatal(err)
		}
		if err = file.Close(); err != nil {
			t.Fatal(err)
		}
		valid := len(names) == 2 && names[0] == pairNames[0] && names[1] == pairNames[1]
		if e := unpackWindowsPair(file.Name(), t.TempDir()); (e == nil) != valid {
			t.Fatal(names, e)
		}
	}
}
func TestWindowsPairRollback(t *testing.T) {
	for _, mode := range []string{"success", "partial", "probe"} {
		t.Run(mode, func(t *testing.T) {
			dir, stage := t.TempDir(), t.TempDir()
			for _, name := range pairNames {
				if err := os.WriteFile(filepath.Join(dir, name), []byte("previous"), 0600); err != nil {
					t.Fatal(err)
				}
				if mode == "partial" && name == pairNames[1] {
					continue
				}
				if err := os.WriteFile(filepath.Join(stage, name), []byte("new"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			e := replaceWindowsPair(dir, stage, filepath.Join(dir, "backup"), func() error {
				if mode == "probe" {
					return errors.New("failed probe")
				}
				return nil
			})
			want := "previous"
			if mode == "success" {
				want = "new"
			}
			if (e == nil) != (mode == "success") {
				t.Fatal(e)
			}
			for _, name := range pairNames {
				if data, err := os.ReadFile(filepath.Join(dir, name)); err != nil || string(data) != want {
					t.Fatal(name, err, string(data))
				}
			}
		})
	}
}
