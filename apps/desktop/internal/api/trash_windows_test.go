package api

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsTrashRejectsUnsafeTargets(t *testing.T) {
	for _, path := range []string{"", "C:\\", "relative.txt", `\\server\share\file.txt`} {
		if trashLocalPath(t.Context(), path) == nil {
			t.Fatalf("expected refusal for %q", path)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	file := filepath.Join(t.TempDir(), "Сохранить.txt")
	if err := os.WriteFile(file, []byte("file"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := trashLocalPath(ctx, file); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if b, e := os.ReadFile(file); e != nil || string(b) != "file" {
		t.Fatal(e)
	}
}
