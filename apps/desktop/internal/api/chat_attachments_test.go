package api

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestChatAttachmentName(t *testing.T) {
	cases := map[string]string{
		"clip.mov":             "clip.mov",
		"../../etc/passwd":     "passwd",
		"C:\\Users\\me\\a.pdf": "a.pdf",
		"":                     "attachment",
		"..":                   "attachment",
		"bad\x00name.txt":      "bad_name.txt",
	}
	for in, want := range cases {
		if got := chatAttachmentName(in); got != want {
			t.Fatalf("%q -> %q, want %q", in, got, want)
		}
	}
	long := chatAttachmentName(strings.Repeat("я", 150) + ".mp4")
	if len(long) > 200 || !strings.HasSuffix(long, ".mp4") {
		t.Fatalf("long name %q (%d bytes)", long, len(long))
	}
}

func TestChatAttachmentUploadStoresFileInAppData(t *testing.T) {
	dir := t.TempDir()
	a := &API{Store: &Store{Dir: dir}}
	video := append([]byte{0, 0, 0, 0x18}, []byte("ftypmp42 video bytes")...)
	req := httptest.NewRequest("POST", "/api/chat/attachment?name=demo.mp4&type=video%2Fmp4", bytes.NewReader(video))
	req.Header.Set("Content-Type", "application/octet-stream")
	rec := httptest.NewRecorder()
	a.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	body := rec.Body.String()
	if !strings.Contains(body, `"kind":"file"`) || !strings.Contains(body, `"label":"demo.mp4"`) || !strings.Contains(body, `"mimeType":"video/mp4"`) {
		t.Fatalf("body %s", body)
	}
	matches, _ := filepath.Glob(filepath.Join(dir, "chat-attachments", "*", "demo.mp4"))
	if len(matches) != 1 {
		t.Fatalf("stored files %v", matches)
	}
	stored, _ := os.ReadFile(matches[0])
	if !bytes.Equal(stored, video) {
		t.Fatalf("stored %q", stored)
	}
}

func TestChatAttachmentUploadRejectsEmptyAndOversized(t *testing.T) {
	dir := t.TempDir()
	if _, err := storeChatAttachment(dir, "empty.bin", "", bytes.NewReader(nil)); err == nil {
		t.Fatal("empty upload accepted")
	}
	rec := httptest.NewRecorder()
	big := http.MaxBytesReader(rec, ioNopCloser{bytes.NewReader(make([]byte, 64))}, 16)
	if _, err := storeChatAttachment(dir, "big.bin", "", big); err == nil || err.Error() != "Attachments must fit within 50 MB" {
		t.Fatalf("oversized error %v", err)
	}
	left, _ := filepath.Glob(filepath.Join(dir, "chat-attachments", "*", "*"))
	if len(left) != 0 {
		t.Fatalf("leftover files %v", left)
	}
}

type ioNopCloser struct{ *bytes.Reader }

func (ioNopCloser) Close() error { return nil }
