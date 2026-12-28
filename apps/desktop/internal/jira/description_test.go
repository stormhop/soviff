package jira

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sync/atomic"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestJiraDescriptionWikiEditsRequireCurrentSourceAndPermission(t *testing.T) {
	var saved atomic.Int32
	var locked atomic.Bool
	original := "h3. Heading\n\n*Original*"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/api/2/issue/APP-12" {
			t.Error(r.URL)
			http.NotFound(w, r)
			return
		}
		switch r.Method {
		case "GET":
			operations := []string{"set"}
			if locked.Load() {
				operations = nil
			}
			encoded, _ := json.Marshal(operations)
			if locked.Load() {
				encoded = []byte("[]")
			}
			fmt.Fprintf(w, `{"fields":{"description":%q},"editmeta":{"fields":{"description":{"operations":%s,"name":"Description","required":true}}}}`, original, encoded)
		case "PUT":
			var fields struct{ Fields map[string]any }
			if err := json.NewDecoder(r.Body).Decode(&fields); err != nil || len(fields.Fields) != 1 || fields.Fields["description"] != "*New*" {
				t.Errorf("unexpected update %v %v", fields, err)
			}
			saved.Add(1)
			w.WriteHeader(204)
		default:
			t.Error(r.Method)
		}
	}))
	defer srv.Close()
	c := Client{Client: tracker.Client{URL: srv.URL}, AuthType: "server"}
	fields, err := c.EditFields(t.Context(), "APP-12")
	meta := asMap(fields["description"])
	if err != nil || meta["current"] != original || meta["wiki"] != true || meta["multiline"] != true {
		t.Fatal(fields, err)
	}
	if got := c.PreviewDescription(original); got != "### Heading\n\n**Original**" {
		t.Errorf("preview: %q", got)
	}
	change := func(before string, next any, want bool) {
		t.Helper()
		err := c.UpdateIssue(t.Context(), "APP-12", IssueUpdate{Fields: map[string]any{"description": next}, ExpectedDescription: &before})
		if (err == nil) != want {
			t.Errorf("unexpected result %v", err)
		}
	}
	change(original, "*New*", true)
	change("stale", "*New*", false)
	change(original, nil, false)
	locked.Store(true)
	change(original, "*New*", false)
	if saved.Load() != 1 {
		t.Errorf("unexpected writes: %d", saved.Load())
	}
}

func TestJiraDescriptionDocumentKeepsFormattingAndUnchangedCloudBlocks(t *testing.T) {
	mention := map[string]any{"type": "paragraph", "content": []any{map[string]any{"type": "mention", "attrs": map[string]any{"id": "user-123", "text": "@Alex"}}}}
	original := map[string]any{"type": "doc", "content": []any{mention}}
	body := "@Alex\n\n### Heading\n\n**Bold** and *italic* [link](https://example.test)\n\n- first\n- second\n\n> Quote\n\n~~~go\nfmt.Println(1)\n~~~"
	doc := descriptionDocument(body, original)
	blocks := doc["content"].([]any)
	if len(blocks) != 6 || !reflect.DeepEqual(blocks[0], mention) {
		t.Fatalf("blocks: %#v", blocks)
	}
	for i, typ := range []string{"paragraph", "heading", "paragraph", "bulletList", "blockquote", "codeBlock"} {
		if asMap(blocks[i])["type"] != typ {
			t.Errorf("%d: %v", i, blocks[i])
		}
	}
	if got := parseDescription(blocks[2]); got != "**Bold** and *italic* [link](https://example.test)" {
		t.Error(got)
	}
	if got := (Client{AuthType: "cloud"}).PreviewDescription("**Bold**"); got != "**Bold**" {
		t.Error(got)
	}
}
