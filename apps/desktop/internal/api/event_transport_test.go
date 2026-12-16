package api

import (
	"context"
	"net/http"
	"testing"
	"time"
)

func TestNativeEventsRequireOneUseWindowTicket(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	defer a.Close()
	const origin = "http://wails.localhost"
	if _, err := a.eventURL("https://example.com"); err == nil {
		t.Fatal("untrusted window")
	}
	url, err := a.eventURL(origin)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	get := func(from string, status int) *http.Response {
		t.Helper()
		r, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
		r.Header.Set("Origin", from)
		res, e := http.DefaultClient.Do(r)
		if e != nil {
			t.Fatal(e)
		}
		if res.StatusCode != status {
			res.Body.Close()
			t.Fatalf("%s: %d", from, res.StatusCode)
		}
		return res
	}
	get("http://127.0.0.1", 403).Body.Close()
	res := get(origin, 200)
	defer res.Body.Close()
	if res.Header.Get("Access-Control-Allow-Origin") != origin {
		t.Fatal("missing CORS origin")
	}
	get(origin, 403).Body.Close()
	if err := h.DB().TerminalEvent("orchestration.updated", map[string]string{}); err != nil {
		t.Fatal(err)
	}
	got := readSSEEvents(t, res, 1, 2*time.Second)
	if string(got[0].Type) != "orchestration.updated" {
		t.Fatal(got)
	}
	a.Close()
	if _, err = a.eventURL(origin); err == nil {
		t.Fatal("transport restarted after close")
	}
}

func TestNativeEventsReplayMultiplePages(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	defer a.Close()
	const origin = "http://wails.localhost"
	for i := 0; i < 2003; i++ {
		if err := h.DB().TerminalEvent("orchestration.updated", map[string]int{"step": i}); err != nil {
			t.Fatal(err)
		}
	}
	endpoint, err := a.eventURL(origin)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", endpoint+"?since=0", nil)
	req.Header.Set("Origin", origin)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	got := readSSEEvents(t, res, 2003, 7*time.Second)
	for i, event := range got {
		if event.Seq != uint64(i+1) {
			t.Fatalf("event %d has sequence %d", i, event.Seq)
		}
	}
}
