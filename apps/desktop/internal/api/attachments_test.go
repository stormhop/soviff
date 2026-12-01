package api

import (
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"github.com/stormhop/hunklo/apps/desktop/internal/orchestrator"
)

func TestAttachmentLimitBeforeCreatingThread(t *testing.T) {
	t.Parallel()
	d := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	body := strings.Repeat("я", 31997)
	file := Attachment{Kind: "file", Path: "x", Content: body}
	if size := model.TurnInputSize("x", []Attachment{file}); size != 64000 {
		t.Fatalf("boundary size %d", size)
	}
	_, err := h.SendThread(ThreadSendRequest{Repo: d, Prompt: "xx", Attachments: []Attachment{file}})
	if !errors.Is(err, orchestrator.ErrEmptyPrompt) {
		t.Fatalf("oversized request returned %v", err)
	}
	list, err := h.ListThreads(ThreadsListRequest{Repo: d})
	if err != nil || len(list.Threads) != 0 {
		t.Fatalf("rejected input created thread: %+v %v", list, err)
	}
}

func TestProjectAttachmentContentAndCapabilities(t *testing.T) {
	t.Parallel()
	d := repo(t)
	write(t, d, "draft.txt", "Привет\r\n")
	file, err := projectAttachment(d, "draft.txt")
	if err != nil || file.Kind != "file" || file.Path != "draft.txt" || file.Content != "Привет\r\n" {
		t.Fatalf("attachment %+v %v", file, err)
	}
	external := filepath.Join(t.TempDir(), "secret.txt")
	if err = os.WriteFile(external, []byte("external"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.Symlink(external, filepath.Join(d, "link.txt")); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"link.txt", "../secret.txt", ".git/config"} {
		if _, err = projectAttachment(d, path); err == nil {
			t.Fatalf("accepted %s", path)
		}
	}
	img := Attachment{Kind: "image", MimeType: "image/png", Content: base64.StdEncoding.EncodeToString([]byte("\x89PNG\r\n\x1a\n"))}
	if err = validateAttachments([]Attachment{img}, true); err != nil {
		t.Fatal(err)
	}
	if err = validateAttachments([]Attachment{img}, false); err == nil {
		t.Fatal("accepted image without capability")
	}
	img.MimeType = "image/jpeg"
	if err = validateAttachments([]Attachment{img}, true); err == nil {
		t.Fatal("accepted invalid mime type")
	}
}
