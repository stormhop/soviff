package api

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func TestExternalChatFileUsesOriginalMessage(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	project := Request{}
	project.Path = repo(t)
	result, err := a.workspaceRoute("project/add", project)
	if err != nil {
		t.Fatal(err)
	}
	workspaces, err := h.workspaceList(result.(model.Project).ID)
	if err != nil {
		t.Fatal(err)
	}
	w := workspaces[0]
	file := filepath.Join(t.TempDir(), "example file.sql")
	if err = os.WriteFile(file, []byte("SELECT 42;"), 0600); err != nil {
		t.Fatal(err)
	}
	canonical, err := filepath.EvalSymlinks(file)
	if err != nil {
		t.Fatal(err)
	}
	history := store.ChatImport{Turns: []store.ImportedTurn{{ID: "turn", AnswerID: "msg", Answer: "[SQL](<" + file + ":3>)"}}}
	thread, err := h.createThread(ThreadCreateRequest{WorkspaceID: w.ID, Provider: "codex"}, &history)
	if err != nil {
		t.Fatal(err)
	}
	r := Request{ThreadID: thread.ID, ID: "msg", Text: file + ":3"}
	r.Path = canonical
	result, err = a.chatFile(w, r, true)
	if err != nil || result.(editorFile).Content != "SELECT 42;" {
		t.Fatal(result, err)
	}
	r.ID = "unrelated"
	if _, err = a.chatFile(w, r, true); err == nil {
		t.Fatal("unrelated message opened a file")
	}
	r.ID = "msg"
	r.Path += ".other"
	if _, err = a.chatFile(w, r, true); err == nil {
		t.Fatal("changed destination accepted")
	}
}

func TestChatImageRequiresMessageSource(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	project := Request{}
	project.Path = repo(t)
	result, err := a.workspaceRoute("project/add", project)
	if err != nil {
		t.Fatal(err)
	}
	workspaces, err := h.workspaceList(result.(model.Project).ID)
	if err != nil {
		t.Fatal(err)
	}
	w := workspaces[0]
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII="
	data, err := base64.StdEncoding.DecodeString(png)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	external := filepath.Join(dir, "outside file.png")
	attached := filepath.Join(dir, "attached.png")
	write(t, dir, "outside file.png", string(data))
	write(t, dir, "attached.png", string(data))
	write(t, w.Path, "chart.svg", `<svg xmlns="http://www.w3.org/2000/svg"/>`)
	write(t, w.Path, "fake.png", "not an image")
	write(t, w.Path, "fake.svg", "<html/>")
	history := store.ChatImport{Turns: []store.ImportedTurn{{ID: "turn", AnswerID: "reply", Answer: "![file](<" + external + ">) ![chart](./chart.svg) ![fake](fake.png) ![fake](fake.svg)"}}}
	thread, err := h.createThread(ThreadCreateRequest{WorkspaceID: w.ID, Provider: "codex"}, &history)
	if err != nil {
		t.Fatal(err)
	}
	payload, _ := json.Marshal(model.MessagePayload{Attachments: []model.Attachment{{Kind: "file", Path: attached, MimeType: "image/png"}}})
	if _, err := h.DB().RecordCompletedItem(thread.ID, model.Item{ID: "prompt", TurnID: "turn", Kind: model.ItemUserMessage, Payload: payload}); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct{ item, path, mime string }{
		{"reply", strings.ReplaceAll(external, " ", "%20"), "image/png"},
		{"reply", "./chart.svg", "image/svg+xml"},
		{"prompt", attached, "image/png"},
		{"reply", attached, ""},
		{"prompt", external, ""},
		{"other", external, ""},
		{"reply", "fake.png", ""},
		{"reply", "fake.svg", ""},
	} {
		body, _ := json.Marshal(map[string]string{"workspaceId": w.ID, "threadId": thread.ID, "id": test.item, "text": test.path})
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("POST", "/api/fs/chat-image", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		a.ServeHTTP(rec, req)
		if test.mime == "" {
			if rec.Code == 200 {
				t.Fatalf("unexpected access for %s to %s", test.item, test.path)
			}
			continue
		}
		var image chatImageData
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &image) != nil || image.MimeType != test.mime || image.Content == "" || (test.mime == "image/png" && image.Content != png) {
			t.Fatalf("%s: %d %s", test.path, rec.Code, rec.Body.String())
		}
	}
}

func TestChatFileCitationMatchesOnlyLinkedPath(t *testing.T) {
	const file = "/tmp/База знаний/Kurlo [Flows] (2).pdf"
	const citation = `:codex-file-citation{path="` + file + `" artifact_kind="pdf" purpose="output"}`
	for _, test := range []struct {
		message string
		href    string
		want    bool
	}{
		{citation, file, true},
		{"PDF: " + citation + " and more", strings.ReplaceAll(file, " ", "%20"), true},
		{`::codex-file-citation{purpose="input" path="/tmp/other.md"}`, "/tmp/other.md", true},
		{citation, file + ".other", false},
		{"`" + citation + "`", file, false},
		{"~~~md\n" + citation + "\n~~~", file, false},
		{"    " + citation, file, false},
		{"\\" + citation, file, false},
		{"[" + citation + "](https://example.com)", file, false},
		{strings.TrimSuffix(citation, "}"), file, false},
		{`:codex-file-citation{path="/tmp/other.md" path="` + file + `"}`, file, false},
		{`:codex-file-citation{path="javascript:alert(1)"}`, "javascript:alert(1)", false},
		{`:codex-file-citation{path="/tmp/100%20.pdf"}`, "/tmp/100%2520.pdf", true},
		{`:codex-file-citation{path="/tmp/100%20.pdf"}`, "/tmp/100 .pdf", false},
	} {
		if got := messageLinksFile(test.message, test.href); got != test.want {
			t.Errorf("messageLinksFile(%q, %q) = %t", test.message, test.href, got)
		}
	}
}
