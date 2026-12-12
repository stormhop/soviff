package browser

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPreview(t *testing.T) {
	var m Manager
	defer m.Close("")
	for _, raw := range []string{"http://example.org:8080", "file:///tmp/test", "http://user@localhost:5000", "http://127.0.0.1:7421"} {
		if _, err := m.Open(raw, "127.0.0.1:7421"); err == nil {
			t.Fatalf("accepted %q", raw)
		}
	}
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RawQuery != "q=1" || r.Header.Get("Cookie") != "" {
			t.Error("unexpected forwarded request")
		}
		w.Header().Set("Content-Type", "text/html")
		w.Header().Set("Set-Cookie", "foo=test")
		io.WriteString(w, "<!doctype html><title>Preview</title>")
	}))
	defer site.Close()
	s, err := m.Open(site.URL, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = m.Open(s.Origin, ""); err == nil {
		t.Fatal("proxy recursion")
	}
	for _, auth := range []bool{false, true} {
		raw := s.Origin + "/page?q=1"
		if auth {
			raw += "&__soviff_preview=" + s.ID
		}
		req, _ := http.NewRequest("GET", raw, nil)
		req.Header.Set("Cookie", "private=test")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil {
			t.Fatal(err)
		}
		if auth && (res.StatusCode != 200 || !strings.Contains(string(body), "soviff-preview") || res.Header.Get("Set-Cookie") != "") {
			t.Fatal("missing or unsafe preview")
		}
		if !auth && res.StatusCode != 403 {
			t.Fatalf("unauthorized result %d", res.StatusCode)
		}
	}
	m.Close(s.ID)
	if res, err := http.Get(s.Origin); err == nil {
		res.Body.Close()
		t.Fatal("listener survived close")
	}
}

func TestPreviewRedirects(t *testing.T) {
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/start":
			http.Redirect(w, r, "/notes?section=1", http.StatusFound)
		case "/out":
			http.Redirect(w, r, "https://example.org/notes", http.StatusFound)
		default:
			if r.URL.Query().Has("__soviff_preview") {
				t.Error("preview key reached upstream")
			}
			w.Header().Set("Content-Type", "text/html")
			io.WriteString(w, "<h1>Notes</h1>")
		}
	}))
	defer site.Close()
	var m Manager
	defer m.Close("")
	s, err := m.Open(site.URL, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range []struct{ path, want string }{{"/start", "<h1>Notes</h1>"}, {"/out", "Open redirect destination"}} {
		resp, err := http.Get(s.Origin + item.path + "?__soviff_preview=" + s.ID)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil || resp.StatusCode != 200 || !strings.Contains(string(body), item.want) {
			t.Fatalf("%s: %d %v", item.path, resp.StatusCode, err)
		}
	}
}
