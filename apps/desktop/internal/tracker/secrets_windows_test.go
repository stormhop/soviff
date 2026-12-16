package tracker

import (
	"bytes"
	"os"
	"strings"
	"testing"
)

func TestWindowsSecretStore(t *testing.T) {
	t.Setenv("LOCALAPPDATA", t.TempDir())
	ctx := t.Context()
	s := windowsSecrets{}
	secret := strings.Repeat("пример-secret-", 4096)
	if err := s.Save(ctx, "hosted", "one", secret); err != nil {
		t.Fatal(err)
	}
	file, _ := secretPath("hosted", "one")
	b, e := os.ReadFile(file)
	if e != nil || bytes.Contains(b, []byte("secret-")) || !s.Has(ctx, "hosted", "one") || s.Has(ctx, "hosted", "two") {
		t.Fatal("secret storage", e)
	}
	if got, e := s.Load(ctx, "hosted", "one"); e != nil || got != secret {
		t.Fatal("round trip", e)
	}
	if e = s.Save(ctx, "hosted", "one", "replacement"); e != nil {
		t.Fatal(e)
	}
	if got, e := s.Load(ctx, "hosted", "one"); e != nil || got != "replacement" {
		t.Fatal(e)
	}
	if e = os.WriteFile(file, []byte("broken"), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e = s.Load(ctx, "hosted", "one"); e == nil || !s.Has(ctx, "hosted", "one") {
		t.Fatal("failed to report corruption")
	}
	if e = s.Delete(ctx, "hosted", "one"); e != nil || s.Has(ctx, "hosted", "one") {
		t.Fatal(e)
	}
}
