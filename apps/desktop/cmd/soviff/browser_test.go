package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCaptureLoginURL(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "soviff-sign-in-test")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(dir, "soviff-login-browser.exe")
	if err := captureLoginURL(exe, []string{"https://example.com/"}); err == nil {
		t.Fatal("unexpected URL accepted")
	}
	link := "https://claude.ai/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A8321"
	if err := captureLoginURL(exe, []string{link}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(exe + ".link")
	if err != nil || string(data) != link {
		t.Fatal(err)
	}
}
