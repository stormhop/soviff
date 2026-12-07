package api

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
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

func TestChatAttachmentFromPath(t *testing.T) {
	dir := t.TempDir()
	textPath := filepath.Join(dir, "notes.md")
	if err := os.WriteFile(textPath, []byte("hello world"), 0o600); err != nil {
		t.Fatal(err)
	}
	pngBytes, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=")
	if err != nil {
		t.Fatal(err)
	}
	imgPath := filepath.Join(dir, "shot.png")
	if err := os.WriteFile(imgPath, pngBytes, 0o600); err != nil {
		t.Fatal(err)
	}
	subDir := filepath.Join(dir, "docs")
	if err := os.Mkdir(subDir, 0o700); err != nil {
		t.Fatal(err)
	}

	fileAtt, err := chatAttachmentFromPath(textPath, true)
	if err != nil {
		t.Fatalf("text file: %v", err)
	}
	if fileAtt.Kind != "file" || fileAtt.Path != textPath || fileAtt.Label != "notes.md" {
		t.Fatalf("unexpected text attachment: %+v", fileAtt)
	}

	imgAtt, err := chatAttachmentFromPath(imgPath, true)
	if err != nil {
		t.Fatalf("inline image: %v", err)
	}
	if imgAtt.Kind != "image" || imgAtt.MimeType != "image/png" || imgAtt.Label != "shot.png" || imgAtt.Content == "" {
		t.Fatalf("unexpected inline image attachment: %+v", imgAtt)
	}

	imgAsFile, err := chatAttachmentFromPath(imgPath, false)
	if err != nil {
		t.Fatalf("image without inline: %v", err)
	}
	if imgAsFile.Kind != "file" || imgAsFile.Path != imgPath || imgAsFile.MimeType != "image/png" {
		t.Fatalf("unexpected file image attachment: %+v", imgAsFile)
	}

	folderAtt, err := chatAttachmentFromPath(subDir, true)
	if err != nil {
		t.Fatalf("folder: %v", err)
	}
	if folderAtt.Kind != "folder" || folderAtt.Path != subDir || folderAtt.Label != "docs" {
		t.Fatalf("unexpected folder attachment: %+v", folderAtt)
	}

	if _, err := chatAttachmentFromPath("relative.txt", true); err == nil {
		t.Fatal("relative path accepted")
	}
	if _, err := chatAttachmentFromPath(filepath.Join(dir, "missing.txt"), true); err == nil {
		t.Fatal("missing path accepted")
	}

	body, _ := json.Marshal(map[string]any{"path": textPath, "inlineImages": true})
	a := &API{}
	req := httptest.NewRequest("POST", "/api/chat/attachment/path", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	a.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"label":"notes.md"`) {
		t.Fatalf("unexpected response: %s", rec.Body.String())
	}
}
