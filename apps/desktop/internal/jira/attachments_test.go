package jira

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

func TestAttachmentContentRequiresIssueMembershipAndSameSiteURL(t *testing.T) {
	image := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 0, 0, 0, 13, 'I', 'H', 'D', 'R', 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137}
	var attachmentRequests int
	var server *httptest.Server
	server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer jira-secret" {
			t.Errorf("unexpected authorization header %q", r.Header.Get("Authorization"))
		}
		switch r.URL.Path {
		case "/rest/api/2/issue/APP-1":
			if r.URL.Query().Get("fields") != "attachment" {
				t.Errorf("unexpected issue fields query %q", r.URL.RawQuery)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"fields": map[string]any{"attachment": []any{
				map[string]any{"id": "7", "filename": "diagram.png", "mimeType": "image/png", "size": len(image), "content": server.URL + "/secure/attachment/7/diagram.png"},
				map[string]any{"id": "9", "filename": "diagram.svg", "mimeType": "image/svg+xml", "size": 6, "content": server.URL + "/secure/attachment/9/diagram.svg"},
			}}})
		case "/secure/attachment/7/diagram.png":
			attachmentRequests++
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(image)
		case "/secure/attachment/9/diagram.svg":
			attachmentRequests++
			w.Header().Set("Content-Type", "image/svg+xml")
			_, _ = w.Write([]byte("<svg/>"))
		default:
			t.Errorf("unexpected endpoint %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	c := Client{Client: tracker.Client{URL: server.URL, Token: "jira-secret", HTTP: server.Client()}, BrowseURL: server.URL, AuthType: "server"}
	data, kind, filename, err := c.AttachmentContent(context.Background(), "APP-1", "7")
	if err != nil {
		t.Fatal(err)
	}
	if kind != "image/png" || filename != "diagram.png" || string(data) != string(image) || attachmentRequests != 1 {
		t.Fatalf("unexpected attachment %q %q %q requests %d", kind, filename, data, attachmentRequests)
	}
	svg, kind, filename, err := c.AttachmentContent(context.Background(), "APP-1", "9")
	if err != nil || kind != "image/svg+xml" || filename != "diagram.svg" || string(svg) != "<svg/>" || attachmentRequests != 2 {
		t.Fatalf("unexpected SVG attachment %q %q %q requests %d error %v", kind, filename, svg, attachmentRequests, err)
	}
	if _, _, _, err := c.AttachmentContent(context.Background(), "APP-1", "8"); err == nil {
		t.Fatal("attachment not linked to issue was accepted")
	}
	if attachmentRequests != 2 {
		t.Fatalf("downloaded an unlinked attachment %d times", attachmentRequests)
	}
}

func TestAttachmentTargetRejectsOtherOriginAndUnrelatedPath(t *testing.T) {
	c := Client{Client: tracker.Client{URL: "https://api.example.test"}, BrowseURL: "https://jira.example.test", AuthType: "server"}
	for _, target := range []string{
		"https://evil.example/secure/attachment/7/a.png",
		"https://jira.example.test/other/attachment/7/a.png",
		"https://jira.example.test/secure/attachment/7/../admin",
		"https://jira.example.test/secure/attachment/7/%2e%2e",
		"https://jira.example.test/secure/attachment/7/..%2fother",
		"https://user@jira.example.test/secure/attachment/7/a.png",
		"//other.example.test/secure/attachment/7/a.png",
		"https://jira.example.test/secure/useravatar/7/a.png",
		"https://jira.example.test/rest/api/2/attachment/content/8",
		"https://jira.example.test.evil.example/secure/attachment/7/a.png",
	} {
		if _, err := c.attachmentTarget(target, "7"); err == nil {
			t.Errorf("accepted attachment target %q", target)
		}
	}
	for _, target := range []string{
		"https://jira.example.test/secure/attachment/7/a.png",
		"secure/attachment/7/a.png",
		"//jira.example.test/secure/attachment/7/a.png",
		"/secure/attachment/7/a.png",
		"https://api.example.test/ex/jira/cloud/attachment/content/7",
	} {
		if _, err := c.attachmentTarget(target, "7"); err != nil {
			t.Errorf("rejected configured attachment target %q: %v", target, err)
		}
	}
}

func TestMapAttachmentsInfersOnlyLikelyImportedImageMIME(t *testing.T) {
	items := mapAttachments([]any{
		map[string]any{"id": "7", "filename": "diagram.PNG", "mimeType": "application/octet-stream", "size": float64(42)},
		map[string]any{"id": "8", "filename": "diagram.svg", "mediaType": "application/octet-stream", "size": float64(64)},
		map[string]any{"id": "9", "filename": "document.pdf", "mimeType": "application/octet-stream", "size": float64(74)},
		map[string]any{"id": "10", "filename": "portrait.png", "mimeType": "image/png", "size": float64(82)},
	})
	if len(items) != 4 || items[0].MIMEType != "image/png" || items[1].MIMEType != "image/svg+xml" ||
		items[2].MIMEType != "application/octet-stream" || items[3].MIMEType != "image/png" {
		t.Fatalf("unexpected inferred metadata %+v", items)
	}
}

func TestMapAttachmentsFiltersMalformedMetadata(t *testing.T) {
	items := mapAttachments([]any{
		map[string]any{"id": "7", "filename": "diagram.png", "mimeType": "image/png; charset=binary", "size": float64(42)},
		map[string]any{"id": "", "filename": "missing-id.png", "mimeType": "image/png", "size": float64(42)},
		map[string]any{"id": "8", "filename": "missing-type.png", "size": float64(42)},
	})
	if len(items) != 2 || items[0].MIMEType != "image/png" || items[0].Size != 42 || items[1].ID != "8" {
		t.Fatalf("unexpected attachment metadata: %+v", items)
	}
	if strings.Contains(items[0].Filename, "\\") {
		t.Fatalf("unexpected mapped attachment: %+v", items[0])
	}
}

func TestJiraCloudImageUsesConfiguredAPIWithoutFollowingRedirects(t *testing.T) {
	fetched := 0
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name, token, ok := r.BasicAuth()
		if !ok || name != "user@test.invalid" || token != "fixture" {
			t.Error("wrong cloud credentials")
		}
		switch r.URL.Path {
		case "/ex/jira/tenant/rest/api/3/issue/ISS-4":
			fmt.Fprint(w, `{"fields":{"attachment":[{"id":11,"filename":"plot.png","mimeType":"image/png","size":9},{"id":"12","filename":"other.png","mimeType":"image/png","size":9},{"id":13,"filename":"large.png","mimeType":"image/png","size":12582912},{"id":14,"filename":"wrong.svg","mimeType":"image/svg+xml","size":9}]}}`)
		case "/ex/jira/tenant/rest/api/3/attachment/content/11":
			fetched++
			if r.URL.Query().Get("redirect") != "false" {
				t.Error("redirect disabling flag missing")
			}
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write([]byte("\x89PNG\r\n\x1a\n\x01"))
		case "/ex/jira/tenant/rest/api/3/attachment/content/12":
			fetched++
			http.Redirect(w, r, "/untrusted", http.StatusFound)
		case "/ex/jira/tenant/rest/api/3/attachment/content/14":
			fetched++
			w.Header().Set("Content-Type", "image/svg+xml")
			fmt.Fprint(w, "<html><svg></svg></html>")
		default:
			t.Errorf("unexpected request %s", r.URL)
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	c := Client{Client: tracker.Client{URL: srv.URL + "/ex/jira/tenant", Email: "user@test.invalid", Token: "fixture", HTTP: srv.Client()}, BrowseURL: "https://jira.example.test"}
	data, kind, name, err := c.AttachmentContent(context.Background(), "ISS-4", "11")
	if err != nil || len(data) != 9 || kind != "image/png" || name != "plot.png" {
		t.Fatalf("cloud attachment %s %s %d %v", kind, name, len(data), err)
	}
	for _, id := range []string{"12", "13", "14"} {
		if _, _, _, err := c.AttachmentContent(context.Background(), "ISS-4", id); err == nil {
			t.Errorf("unexpectedly previewed cloud attachment %s", id)
		}
	}
	if fetched != 3 {
		t.Fatalf("content calls %d", fetched)
	}
}

func TestJiraCloudMediaUsesAttachmentNames(t *testing.T) {
	var doc map[string]any
	if err := json.Unmarshal([]byte(`{"type":"doc","content":[
		{"type":"mediaSingle","content":[{"type":"media","attrs":{"type":"file","alt":"screen one.png","id":"1c85be20-1ab0-4b9b-8694-629a5923c590"}}]},
		{"type":"mediaInline","attrs":{"type":"file","alt":"report.jpg","id":"12"}},
		{"type":"media","attrs":{"type":"external","alt":"third.png","url":"https://external.test/a.png"}},
		{"type":"media","attrs":{"type":"file","alt":"manual.pdf"}}
	]}`), &doc); err != nil {
		t.Fatal(err)
	}
	body := (Client{}).renderBody(doc)
	if body != "![Jira attachment](jira-attachment:screen%20one.png)\n\n![Jira attachment](jira-attachment:12/report.jpg)" {
		t.Fatalf("body %q", body)
	}
}

func TestJiraRelativeAttachmentKeepsSiteContextPath(t *testing.T) {
	c := Client{Client: tracker.Client{URL: "https://jira.example.test/jira"}, BrowseURL: "https://jira.example.test/jira", AuthType: "server"}
	target, err := c.attachmentTarget("secure/attachment/42/screen.png", "42")
	if err != nil || target.Path != "/jira/secure/attachment/42/screen.png" {
		t.Fatal(target, err)
	}
}
