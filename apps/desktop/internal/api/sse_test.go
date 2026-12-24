package api

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func readSSEEvents(t *testing.T, resp *http.Response, want int, timeout time.Duration) []model.Event {
	t.Helper()
	ch := make(chan model.Event, want+4)
	go func() {
		scanner := bufio.NewScanner(resp.Body)
		var dataLine string
		for scanner.Scan() {
			line := scanner.Text()
			if strings.HasPrefix(line, "data: ") {
				dataLine = strings.TrimPrefix(line, "data: ")
			} else if line == "" && dataLine != "" {
				var ev model.Event
				if json.Unmarshal([]byte(dataLine), &ev) == nil {
					ch <- ev
				}
				dataLine = ""
			}
		}
		close(ch)
	}()
	events := make([]model.Event, 0, want)
	deadline := time.After(timeout)
	for len(events) < want {
		select {
		case ev, ok := <-ch:
			if !ok {
				t.Fatalf("SSE stream closed after %d/%d events: %+v", len(events), want, events)
			}
			events = append(events, ev)
		case <-deadline:
			t.Fatalf("timed out waiting for %d SSE events, got %d: %+v", want, len(events), events)
		}
	}
	return events
}

func TestSSEReplayAndLivePush(t *testing.T) {
	d := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	defer a.Close()

	srv := httptest.NewServer(a)
	defer srv.Close()

	th, err := h.createLegacyTestThread(legacyThreadFixture{Repo: d, Title: "First"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.RenameThread(th.ID, "Second"); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/api/events?since=1", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status=%d", resp.StatusCode)
	}

	go func() {
		time.Sleep(50 * time.Millisecond)
		_, _ = h.RenameThread(th.ID, "Third")
	}()

	got := readSSEEvents(t, resp, 2, 3*time.Second)
	if got[0].Seq != 2 || got[0].Type != model.EventThreadUpdated {
		t.Fatalf("expected replay seq=2, got %+v", got[0])
	}
	if got[1].Seq != 3 || got[1].Type != model.EventThreadUpdated {
		t.Fatalf("expected live seq=3, got %+v", got[1])
	}
}

func TestSSELastEventIDAndOrigin(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	defer a.Close()

	badReq := httptest.NewRequest("GET", "http://localhost/api/events", nil)
	badReq.Header.Set("Origin", "http://evil.example")
	rec := httptest.NewRecorder()
	a.ServeHTTP(rec, badReq)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for untrusted origin, got %d", rec.Code)
	}

	d := repo(t)
	th, err := h.createLegacyTestThread(legacyThreadFixture{Repo: d, Title: "A"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.RenameThread(th.ID, "B"); err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewServer(a)
	defer srv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/api/events", nil)
	req.Header.Set("Last-Event-ID", "1")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	got := readSSEEvents(t, resp, 1, 3*time.Second)
	if got[0].Seq != 2 {
		t.Fatalf("expected Last-Event-ID replay seq=2, got %+v", got[0])
	}
}

func TestSSENoSinceStartsAtLatestSeq(t *testing.T) {
	d := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	defer a.Close()

	deleted, err := h.createLegacyTestThread(legacyThreadFixture{Repo: d, Title: "Deleted"})
	if err != nil {
		t.Fatal(err)
	}
	if err := h.DeleteThread(deleted.ID); err != nil {
		t.Fatal(err)
	}
	live, err := h.createLegacyTestThread(legacyThreadFixture{Repo: d, Title: "Before"})
	if err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewServer(a)
	defer srv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/api/events", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	go func() {
		time.Sleep(50 * time.Millisecond)
		_, _ = h.RenameThread(live.ID, "After")
	}()

	got := readSSEEvents(t, resp, 1, 3*time.Second)
	if got[0].ThreadID != live.ID || got[0].Type != model.EventThreadUpdated {
		t.Fatalf("expected only live event for %s, got %+v", live.ID, got[0])
	}
}

func TestSSERepoChangedEvent(t *testing.T) {
	d := repo(t)
	root, err := Root(d)
	if err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	defer a.Close()

	srv := httptest.NewServer(a)
	defer srv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/api/events?repo="+url.QueryEscape(d), nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	written := make(chan struct{})
	defer func() { cancel(); <-written }()
	go func() {
		defer close(written)
		for text := "changed\n"; ; text += "changed\n" {
			select {
			case <-ctx.Done():
				return
			case <-time.After(150 * time.Millisecond):
			}
			_ = os.WriteFile(filepath.Join(d, "sse_watch.txt"), []byte(text), 0600)
			time.Sleep(850 * time.Millisecond)
		}
	}()

	got := readSSEEvents(t, resp, 1, 15*time.Second)
	if got[0].Type != model.EventRepoChanged {
		t.Fatalf("expected repo.changed, got %+v", got[0])
	}
	var payload model.RepoChangedEventData
	if err := json.Unmarshal(got[0].Data, &payload); err != nil || payload.Repo != root || payload.Version == 0 {
		t.Fatalf("unexpected repo.changed payload: %s %v", string(got[0].Data), err)
	}
}

func TestSSERepoChangedReportsStagingAndCommits(t *testing.T) {
	d := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	defer a.Close()
	events := make(chan model.Event, 32)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	root, err := Root(d)
	if err != nil {
		t.Fatal(err)
	}
	go a.watchEventsRepo(ctx, root, events)
	next := func(accept func(model.RepoChangedEventData) bool, what string) {
		t.Helper()
		deadline := time.After(8 * time.Second)
		for {
			select {
			case ev := <-events:
				var data model.RepoChangedEventData
				if ev.Type == model.EventRepoChanged && json.Unmarshal(ev.Data, &data) == nil && accept(data) {
					return
				}
			case <-deadline:
				t.Fatal("no event for " + what)
			}
		}
	}
	time.Sleep(500 * time.Millisecond)
	gitState := func(e model.RepoChangedEventData) bool { return e.GitStateChanged && !e.HeadChanged }
	write(t, d, "staged.txt", "one\n")
	next(gitState, "new file")
	run(t, d, "add", "staged.txt")
	next(gitState, "staging")
	write(t, d, "staged.txt", "two\n")
	next(gitState, "edit after staging")
	write(t, d, "staged.txt", "three\n")
	next(func(e model.RepoChangedEventData) bool { return !e.GitStateChanged }, "edit with the same status")
	run(t, d, "add", "staged.txt")
	next(gitState, "staging again")
	run(t, d, "commit", "-m", "staged")
	next(func(e model.RepoChangedEventData) bool { return e.HeadChanged }, "commit")
}

func TestNumstatDelayFollowsSlowRepositories(t *testing.T) {
	if got := numstatDelay(10 * time.Millisecond); got != time.Second {
		t.Fatalf("fast repository delay = %s", got)
	}
	if got := numstatDelay(2 * time.Second); got != 6*time.Second {
		t.Fatalf("slow repository delay = %s", got)
	}
}

func TestLineCountsRefreshDuringContinuousWrites(t *testing.T) {
	d := repo(t)
	root, err := Root(d)
	if err != nil {
		t.Fatal(err)
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	defer a.Close()
	if _, err := a.workspaceRoute("project/add", Request{Query: Query{Path: root}}); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	events := make(chan model.Event, 256)
	go a.watchEventsRepo(ctx, root, events)
	time.Sleep(1500 * time.Millisecond)
	deadline := time.Now().Add(6 * time.Second)
	for i := 0; time.Now().Before(deadline); i++ {
		write(t, d, "hello.go", strings.Repeat("line\n", i+1))
		time.Sleep(200 * time.Millisecond)
		if w, err := h.db.WorkspaceAtPath(root); err == nil && w.Added > 0 {
			return
		}
	}
	t.Fatal("line counts did not refresh until writing stopped")
}

type gatedStream struct {
	*httptest.ResponseRecorder
	entered chan struct{}
	release chan struct{}
	seqs    chan string
	blocked bool
}

func (w *gatedStream) Write(data []byte) (int, error) {
	if id, ok := strings.CutPrefix(string(data), "id: "); ok {
		if !w.blocked {
			w.blocked = true
			close(w.entered)
			<-w.release
		}
		w.seqs <- strings.TrimSpace(id)
	}
	return len(data), nil
}

func TestSSESurvivesBurstLargerThanItsBuffer(t *testing.T) {
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	defer a.Close()
	since, err := h.DB().LatestSeq()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	w := &gatedStream{ResponseRecorder: httptest.NewRecorder(), entered: make(chan struct{}), release: make(chan struct{}), seqs: make(chan string, 1000)}
	done := make(chan struct{})
	go func() {
		defer close(done)
		a.streamEvents(w, httptest.NewRequest("GET", "/api/events?since="+fmt.Sprint(since), nil).WithContext(ctx))
	}()
	send := func() {
		if err := h.DB().TerminalEvent("orchestration.updated", map[string]string{}); err != nil {
			t.Fatal(err)
		}
	}
	send()
	select {
	case <-w.entered:
	case <-time.After(5 * time.Second):
		t.Fatal("stream did not start")
	}
	for range 400 {
		send()
	}
	close(w.release)
	for i := range 401 {
		select {
		case got := <-w.seqs:
			if got != fmt.Sprint(since+uint64(i)+1) {
				t.Fatalf("event %d has seq %s", i, got)
			}
		case <-done:
			t.Fatalf("stream closed after %d events", i)
		case <-time.After(5 * time.Second):
			t.Fatalf("stream stalled after %d events", i)
		}
	}
	h.DB().Hub().Close()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("stream outlived the event hub")
	}
}

func TestSSEDeliversPromptSuggestionsWithoutLosingPosition(t *testing.T) {
	d := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Store: h.store, Harness: h}
	defer a.Close()
	th, err := h.createLegacyTestThread(legacyThreadFixture{Repo: d, Title: "First"})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(a)
	defer srv.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/api/events", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	latest, err := h.DB().LatestSeq()
	if err != nil {
		t.Fatal(err)
	}
	(&threadSink{h: h, threadID: th.ID}).PromptSuggestion("Run the tests")
	h.DB().Hub().Publish(model.Event{Seq: latest, Type: model.EventThreadUpdated, ThreadID: th.ID})
	if _, err := h.RenameThread(th.ID, "Second"); err != nil {
		t.Fatal(err)
	}

	got := readSSEEvents(t, resp, 2, 3*time.Second)
	if got[0].Type != model.EventPromptSuggestion || got[0].ThreadID != th.ID || string(got[0].Data) != `{"suggestion":"Run the tests"}` {
		t.Fatalf("expected the suggestion, got %+v", got[0])
	}
	if got[1].Type != model.EventThreadUpdated || got[1].Seq <= latest {
		t.Fatalf("an old event was delivered after the suggestion: %+v", got[1])
	}
}
