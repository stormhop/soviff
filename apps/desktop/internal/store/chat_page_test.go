package store

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestChatMatchesVisibleText(t *testing.T) {
	s := openStreamStore(t)
	for _, item := range []model.Item{
		{ID: "answer", Kind: model.ItemAssistantMessage, Payload: json.RawMessage(`{"text":"` + strings.Repeat("a", 220) + `ЁлочкаПроект","providerName":"private-id"}`)},
		{ID: "thought", Kind: model.ItemReasoning, Payload: json.RawMessage(`{"text":"ЁлочкаПроект","summary":"hidden-when-text-exists"}`)},
		{ID: "summary", Kind: model.ItemReasoning, Payload: json.RawMessage(`{"text":"","summary":"**Brief** fallback"}`)},
		{ID: "cmd", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"echo","output":"line\nЁлочкаПроект","exitCode":0}`)},
		{ID: "plan", Kind: model.ItemPlan, Payload: json.RawMessage(`{"steps":[{"text":"Подготовка","status":"completed"}]}`)},
	} {
		item.TurnID = "turn"
		if _, err := s.StartItem("th", item); err != nil {
			t.Fatal(err)
		}
	}
	for query, want := range map[string][]string{
		" ёлочкапроект ":          {"answer", "thought", "cmd"},
		"brief fallback":          {"summary"},
		"hidden-when-text-exists": nil,
		"LINE\nё":                 {"cmd"},
		"подготовка":              {"plan"},
		"private-id":              nil,
		"exitCode":                nil,
		"text":                    nil,
		"completed":               nil,
		"  ":                      nil,
	} {
		got, err := s.ChatMatches(t.Context(), "th", query)
		if err != nil || !slices.Equal(got, want) {
			t.Errorf("%q: got %v want %v err=%v", query, got, want, err)
		}
	}
	if _, err := s.MarkTurnsReverted("th", "turn"); err != nil {
		t.Fatal(err)
	}
	if got, err := s.ChatMatches(t.Context(), "th", "ёлочкапроект"); err != nil || len(got) != 0 {
		t.Fatalf("reverted: %v %v", got, err)
	}
}

func TestChatMatchCountsRenderedFields(t *testing.T) {
	s := openStreamStore(t)
	for _, item := range []model.Item{
		{ID: "prompt", Kind: model.ItemUserMessage, Payload: json.RawMessage(`{"text":"Show\n\n--- Current review context ---\nFile: notes.md\nprivate review","attachments":[{"path":"/hidden/file.txt","label":"visible.txt","kind":"file"}]}`)},
		{ID: "answer", Kind: model.ItemAssistantMessage, Payload: json.RawMessage(`{"text":"**Bold** and normal. [Needle](https://example.test/hidden) needle &amp; more.\n\nNeedle"}`)},
		{ID: "pdf", Kind: model.ItemAssistantMessage, Payload: json.RawMessage(`{"text":":codex-file-citation{path=\"/hidden/Flows.pdf\" purpose=\"output\"}"}`)},
		{ID: "reply", Kind: model.ItemUserMessage, Payload: json.RawMessage(`{"text":"> Replying to my earlier message:\n> First\n> Second\n\nMy answer"}`)},
		{ID: "command", Kind: model.ItemCommand, Payload: json.RawMessage(`{"command":"echo needle","output":"needle"}`)},
	} {
		item.TurnID = "turn"
		if _, err := s.StartItem("th", item); err != nil {
			t.Fatal(err)
		}
	}
	for q, want := range map[string][]ChatMatch{
		"needle":              {{"answer", 3}, {"command", 2}},
		"bold and normal":     {{"answer", 1}},
		"& more":              {{"answer", 1}},
		"first\nsecond":       {{"reply", 1}},
		"replying to":         nil,
		"my answer":           {{"reply", 1}},
		"hidden":              nil,
		"codex-file-citation": nil,
		"flows.pdf":           {{"pdf", 1}},
		"private review":      nil,
		"notes.md":            {{"prompt", 1}},
		"visible.txt":         {{"prompt", 1}},
	} {
		got, err := s.ChatMatchCounts(t.Context(), "th", q)
		if err != nil || !slices.Equal(got, want) {
			t.Errorf("%q: got %v want %v err=%v", q, got, want, err)
		}
	}
}

func TestChatWindowsUseStableThreadCursors(t *testing.T) {
	s := openStreamStore(t)
	_, err := s.db.Exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<1600)
 INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
 SELECT 'm'||i,'th','turn',1+i/3,CASE WHEN i%50=1 THEN 'assistant_message' ELSE 'command' END,'completed',json_object('text',printf('%0300d',i),'phase',CASE WHEN i=1 THEN 'commentary' END) FROM seq`)
	if err != nil {
		t.Fatal(err)
	}
	tail, err := s.ReadChat("th", true)
	if err != nil || len(tail.Items) != 800 || tail.HistoryBefore != "m801" || !tail.Items[599].Preview || tail.Items[600].Preview {
		t.Fatalf("tail: %v %d %q", err, len(tail.Items), tail.HistoryBefore)
	}
	if answer := tail.Items[0]; answer.Preview || !strings.Contains(string(answer.Payload), fmt.Sprintf("%0300d", 801)) || !tail.Items[1].Preview {
		t.Fatalf("answers must arrive whole and steps as previews: %+v", answer)
	}
	_, err = s.db.Exec(`INSERT INTO items VALUES('new','th','turn',900,'assistant_message','completed','{}')`)
	if err != nil {
		t.Fatal(err)
	}
	middle, err := s.EarlierChat("th", ChatCursor{Before: tail.HistoryBefore})
	if err != nil || len(middle.Items) != 800 || middle.HistoryBefore != "m1" || middle.Items[799].ID != "m800" {
		t.Fatalf("middle: %v %d %q", err, len(middle.Items), middle.HistoryBefore)
	}
	first, err := s.EarlierChat("th", ChatCursor{Before: middle.HistoryBefore})
	if err != nil || len(first.Items) != 1 || first.Items[0].ID != "user" || first.HistoryBefore != "" {
		t.Fatalf("first: %+v %v", first, err)
	}
	page, err := s.ChatPageFrom("th", "m301")
	if err != nil || len(page) != 200 || page[0].ID != "m301" || page[199].ID != "m500" || page[0].Preview {
		t.Fatalf("page: %v %d", err, len(page))
	}
	if _, err = s.EarlierChat("th", ChatCursor{Before: "outside"}); err == nil {
		t.Fatal("missing cursor accepted")
	}
	if other, err := s.ChatPageFrom("other", "m301"); err != nil || len(other) > 0 {
		t.Fatal("cursor crossed thread boundary")
	}
	full, err := s.GetThread("th")
	if err != nil || len(full.Items) != 1602 || full.Items[1].Preview {
		t.Fatal("incomplete internal snapshot")
	}
}

func TestRetryCandidatesOnlyLoadLatestFailure(t *testing.T) {
	s := openStreamStore(t)
	if _, err := s.db.Exec(`UPDATE threads SET status='failed' WHERE id='th';
 INSERT INTO items VALUES('one','th','turn',2,'error','completed','{"code":"usage_limit"}'),('two','th','turn',3,'error','completed','{"code":"other"}')`); err != nil {
		t.Fatal(err)
	}
	snaps, err := s.RetryCandidates()
	if err != nil || len(snaps) != 1 || len(snaps[0].Turns) != 1 || len(snaps[0].Items) != 1 || snaps[0].Items[0].ID != "two" {
		t.Fatalf("candidates: %+v %v", snaps, err)
	}
	if _, err = s.db.Exec(`INSERT INTO turns(id,thread_id,turn_index,started_at) VALUES('next','th',4,'2026-01-02T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if snaps, err = s.RetryCandidates(); err != nil || len(snaps) != 0 {
		t.Fatalf("old turn retried: %+v %v", snaps, err)
	}
}

func TestChatSeekAndBothDirections(t *testing.T) {
	s := openStreamStore(t)
	_, err := s.db.Exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<4000)
 INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
 SELECT 'm'||i,'th','turn',1+i,'assistant_message','completed','{}' FROM seq`)
	if err != nil {
		t.Fatal(err)
	}
	tail, err := s.ReadChat("th", true)
	if err != nil || tail.HistoryBefore != "m3201" {
		t.Fatalf("tail %v %v", tail.HistoryBefore, err)
	}
	seek, err := s.EarlierChat("th", ChatCursor{Before: tail.HistoryBefore, Target: "m500"})
	if err != nil || len(seek.Items) != 800 || seek.HistoryBefore != "m101" || seek.HistoryAfter != "m900" || seek.Items[399].ID != "m500" {
		t.Fatalf("seek %d %q %q %v", len(seek.Items), seek.HistoryBefore, seek.HistoryAfter, err)
	}
	forward, err := s.EarlierChat("th", ChatCursor{After: seek.HistoryAfter, Before: tail.HistoryBefore, Forward: true})
	if err != nil || forward.HistoryAfter != "m1700" || forward.Items[0].ID != "m901" {
		t.Fatalf("next %q %v", forward.HistoryAfter, err)
	}
	backward, err := s.EarlierChat("th", ChatCursor{After: forward.HistoryAfter, Before: tail.HistoryBefore})
	if err != nil || backward.HistoryBefore != "m2401" || backward.Items[799].ID != "m3200" {
		t.Fatalf("prev %q %v", backward.HistoryBefore, err)
	}
	rest, err := s.EarlierChat("th", ChatCursor{After: forward.HistoryAfter, Before: backward.HistoryBefore})
	if err != nil || len(rest.Items) != 700 || rest.HistoryBefore != "" || rest.HistoryAfter != "" || rest.Items[0].ID != "m1701" || rest.Items[699].ID != "m2400" {
		t.Fatalf("gap %q %v", rest.HistoryBefore, err)
	}
	if _, err = s.EarlierChat("th", ChatCursor{Before: tail.HistoryBefore, Target: "missing"}); err == nil {
		t.Fatal("missing seek target accepted")
	}
}
