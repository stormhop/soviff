package remote

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func chatDB(t *testing.T) *store.Store {
	t.Helper()
	db := database(t)
	_, _, err := db.StartTurn(model.Turn{ID: "turn", ThreadID: "chat-a"}, model.Item{ID: "user", Kind: model.ItemUserMessage, Payload: json.RawMessage(`{"text":"question","token":"private"}`)}, "claude", "", model.TurnSettings{})
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range []model.Item{
		{ID: "tool", TurnID: "turn", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"git status","cwd":"private"}`)},
		{ID: "answer", TurnID: "turn", Kind: model.ItemAssistantMessage, Status: model.ItemInProgress, Payload: json.RawMessage(`{"text":""}`)},
	} {
		if _, err := db.StartItem("chat-a", item); err != nil {
			t.Fatal(err)
		}
	}
	return db
}

func appendText(t *testing.T, db *store.Store, text string) {
	t.Helper()
	if _, err := db.AppendItemDelta("chat-a", "turn", "answer", text); err != nil {
		t.Fatal(err)
	}
}

func TestStreamReplayAndReset(t *testing.T) {
	db := chatDB(t)
	s := scope{db, "a", "chat-a"}
	read := func(since uint64) store.ChatSync {
		t.Helper()
		f, err := s.sync(t.Context(), Grants{"a": Read}, since)
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(f)
		if strings.Contains(string(raw), "private") {
			t.Fatal("unfiltered data")
		}
		return f
	}
	first := read(0)
	if first.Snapshot == nil || len(first.Snapshot.Items) != 3 || first.Snapshot.Items[1].ID != "tool" || first.Snapshot.Items[1].Text != "" || first.Snapshot.Items[1].Detail != "git status" || first.Snapshot.Items[0].Text != "question" {
		t.Fatal("initial snapshot")
	}
	if _, err := db.SetThreadStatus("chat-b", model.ThreadRunning); err != nil {
		t.Fatal(err)
	}
	if _, err := db.AppendItemDelta("chat-a", "turn", "tool", "private"); err != nil {
		t.Fatal(err)
	}
	appendText(t, db, "Привет")
	f := read(first.Seq)
	if f.Snapshot != nil || len(f.Events) != 1 || f.Events[0].Data.Delta != "Привет" || f.Seq <= first.Seq+1 {
		t.Fatal("wrong replay")
	}
	if same := read(f.Seq); same.Snapshot != nil || len(same.Events) != 0 {
		t.Fatal("duplicate")
	}
	if _, err := db.RequestApproval(model.Approval{ID: "approve", ThreadID: "chat-a", ItemID: "tool", TurnID: "turn", Kind: "command", Command: "private"}); err != nil {
		t.Fatal(err)
	}
	a := read(f.Seq)
	if a.Snapshot == nil || a.Snapshot.Status != model.ThreadWaitingApproval || len(a.Snapshot.Approvals) != 1 || a.Snapshot.Items[2].Text != "Привет" {
		t.Fatal("missing pending approval")
	}
	db.MaxEventsPerThread = 1
	if _, _, err := db.ResolveApproval("approve", "accept"); err != nil {
		t.Fatal(err)
	}
	appendText(t, db, " 🌍")
	if _, err := db.CompleteTurn("chat-a", "turn", "completed", model.ThreadCompleted, model.Usage{}); err != nil {
		t.Fatal(err)
	}
	final := read(first.Seq)
	if final.Snapshot == nil || final.Snapshot.Status != model.ThreadCompleted || len(final.Snapshot.Approvals) != 0 || final.Snapshot.Items[2].Text != "Привет 🌍" {
		t.Fatal("stale snapshot")
	}
}

func TestStreamOverflow(t *testing.T) {
	db := chatDB(t)
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	s := scope{db, "a", "chat-a"}
	n := 0
	text := strings.Repeat("фрагмент🙂", 40000)
	err := s.subscribe(ctx, Grants{"a": Read}, 0, func(f frame) error {
		n++
		switch n {
		case 1:
			for range 130 {
				db.Hub().Publish(model.Event{ThreadID: "chat-a", Seq: f.Seq})
			}
			appendText(t, db, text)
		case 2:
			if f.Snapshot == nil || f.Snapshot.Items[2].Text != text {
				t.Fatal("lost overflow data")
			}
			db.Hub().Publish(model.Event{ThreadID: "chat-a"})
		case 3:
			if f.Snapshot == nil {
				t.Fatal("unsequenced event needs snapshot")
			}
			appendText(t, db, "END")
		case 4:
			if len(f.Events) != 1 || f.Events[0].Data.Delta != "END" {
				t.Fatal("subscription not restored")
			}
			cancel()
		}
		return nil
	})
	if !errors.Is(err, context.Canceled) || n != 4 {
		t.Fatal(n, err)
	}
	saved, err := db.GetThread("chat-a")
	if err != nil || !strings.Contains(string(saved.Items[len(saved.Items)-1].Payload), text+"END") {
		t.Fatal("desktop mismatch", err)
	}
}

func TestStreamSocket(t *testing.T) {
	db := chatDB(t)
	srv := httptest.NewUnstartedServer(nil)
	p, err := newPairing(db, "https://"+srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	invite := mustPanel(t, p, "issue", "a").Invite
	ticket, _, err := p.claim(invite.secret, "phone")
	if err != nil {
		t.Fatal(err)
	}
	mustPanel(t, p, "approve", p.invite.ID)
	key, _ := p.finish(ticket)
	srv.Config.Handler = handler{db: db, pair: p}
	srv.StartTLS()
	defer srv.Close()
	defer p.close()
	ctx, cancel := context.WithTimeout(t.Context(), 6*time.Second)
	defer cancel()
	headers := http.Header{"Origin": {srv.URL}, "Cookie": {sessionName + "=" + key}}
	dial := func(thread string, since uint64) (*websocket.Conn, *http.Response, error) {
		return websocket.Dial(ctx, "wss://"+srv.Listener.Addr().String()+"/v1/chat/stream?project=a&thread="+thread+"&since="+strconv.FormatUint(since, 10), &websocket.DialOptions{HTTPClient: srv.Client(), HTTPHeader: headers})
	}
	if c, res, err := dial("chat-b", 0); err == nil || res == nil || res.StatusCode != 403 {
		if c != nil {
			c.CloseNow()
		}
		t.Fatal("foreign socket")
	}
	snapshot := func(thread string, want int) frame {
		req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/v1/chat/snapshot?project=a&thread="+thread, nil)
		req.Header = headers.Clone()
		req.Header.Set("X-Soviff-Remote", "1")
		res, err := srv.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != want {
			t.Fatal(res.StatusCode)
		}
		var v frame
		if want == 200 {
			if err := json.NewDecoder(res.Body).Decode(&v); err != nil {
				t.Fatal(err)
			}
		}
		return v
	}
	snapshot("chat-b", 403)
	initial := snapshot("chat-a", 200)
	appendText(t, db, "a")
	cursor := initial.Seq
	for _, part := range []string{"a", "c"} {
		c, _, err := dial("chat-a", cursor)
		if err != nil {
			t.Fatal(err)
		}
		defer c.CloseNow()
		var f frame
		if err := wsjson.Read(ctx, c, &f); err != nil {
			t.Fatal(err)
		}
		if f.Session == "" || f.Session != initial.Session || f.Base != cursor || len(f.Events) != 1 || f.Events[0].Data.Delta != part {
			t.Fatal("replay", part)
		}
		if part == "a" {
			if _, err := db.SetThreadStatus("chat-b", model.ThreadRunning); err != nil {
				t.Fatal(err)
			}
			appendText(t, db, "b")
			var live frame
			if err := wsjson.Read(ctx, c, &live); err != nil || len(live.Events) != 1 || live.Events[0].Data.Delta != "b" {
				t.Fatal("live", err)
			}
			cursor = live.Seq
			c.CloseNow()
			appendText(t, db, "c")
		} else {
			mustPanel(t, p, "revoke", mustPanel(t, p, "status", "").Devices[0].ID)
			if _, _, err := c.Read(ctx); err == nil || ctx.Err() != nil {
				t.Fatal("revoke", err)
			}
		}
	}
	snapshot("chat-a", 401)
}

func TestReaderScopeAndOutput(t *testing.T) {
	db := chatDB(t)
	if _, err := db.AppendItemDelta("chat-a", "turn", "tool", "test output"); err != nil {
		t.Fatal(err)
	}
	p, _ := newPairing(db, "https://example.com")
	defer p.close()
	issue := mustPanel(t, p, "issue", "a")
	ticket, _, err := p.claim(issue.Invite.secret, "phone")
	if err != nil {
		t.Fatal(err)
	}
	mustPanel(t, p, "approve", p.invite.ID)
	key, _ := p.finish(ticket)
	h := handler{pair: p, db: db}
	get := func(path string, want int) string {
		t.Helper()
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("X-Soviff-Remote", "1")
		r.AddCookie(&http.Cookie{Name: sessionName, Value: key})
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatal(path, w.Code)
		}
		return w.Body.String()
	}
	for _, route := range []string{"/v1/chats", "/v1/chat/output", "/v1/chat/history"} {
		r := httptest.NewRequest("GET", route, nil)
		r.Header.Set("X-Soviff-Remote", "1")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 401 {
			t.Fatal(route, w.Code)
		}
	}
	get("/v1/chats?project=b", 400)
	var project store.ReaderProject
	if err := json.Unmarshal([]byte(get("/v1/chats", 200)), &project); err != nil || project.ID != "a" || len(project.Chats) != 1 || project.Chats[0].ID != "chat-a" {
		t.Fatal(project, err)
	}
	for _, q := range []string{"project=b&thread=chat-b", "project=a&thread=chat-b", "project=a&thread=scratch", "project=a&thread=chat-task"} {
		get("/v1/chat/history?"+q+"&before=answer", 403)
		get("/v1/chat/output?"+q+"&item=tool", 403)
	}
	const output = "/v1/chat/output?project=a&thread=chat-a&item="
	get(output+"user", 403)
	if strings.TrimSpace(get(output+"tool", 200)) != `"test output"` {
		t.Fatal("unexpected output")
	}
	const history = "/v1/chat/history?project=a&thread=chat-a&before=answer"
	if rows := get(history, 200); !strings.Contains(rows, "question") || strings.Contains(rows, "private") || strings.Contains(rows, "test output") {
		t.Fatal("history projection")
	}
	if err := db.RemoveProject("a"); err != nil {
		t.Fatal(err)
	}
	get("/v1/chats", 403)
	get(history, 403)
	get(output+"tool", 403)
}
