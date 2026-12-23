package store

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func TestChatTitleMigration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "threads.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.db.Exec(`DELETE FROM settings WHERE key='chatTitleMigration';
 INSERT INTO settings VALUES('app','{"generatedChatTitles":false,"uiLanguage":"ru"}','old');
 INSERT INTO threads(id,repo,title,created_at,updated_at) VALUES
 ('first','repo','New chat','old','old'),('second','repo','New thread','old','old'),
 ('manual','repo','Custom','old','old'),('empty','repo','','old','old');
 INSERT INTO turns(id,thread_id,turn_index,status,started_at) VALUES
 ('a','first',1,'reverted','old'),('b','first',2,'completed','old'),('c','first',3,'completed','old'),
 ('d','manual',1,'completed','old'),('e','second',1,'completed','old');
 INSERT INTO items(id,thread_id,turn_id,kind,status,payload_json) VALUES
 ('1','first','a','user_message','completed','{"text":"Reverted"}'),
 ('2','first','c','user_message','completed','{"text":"Later"}'),
 ('3','first','b','user_message','completed','{"text":"  Почини   поиск\nПодробности"}'),
 ('4','manual','d','user_message','completed','{"text":"Ignore"}'),
 ('5','second','e','user_message','completed','{"text":"Second"}')`)
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for id, want := range map[string]string{"first": "Почини поиск", "second": "Second", "manual": "Custom", "empty": ""} {
		var title, updated string
		err = s.db.QueryRow("SELECT title,updated_at FROM threads WHERE id=?", id).Scan(&title, &updated)
		if err != nil || title != want || updated != "old" {
			t.Fatalf("%s: %q, %q, %v", id, title, updated, err)
		}
	}
	var enabled bool
	var lang string
	err = s.db.QueryRow(`SELECT json_extract(value,'$.generatedChatTitles'),json_extract(value,'$.uiLanguage') FROM settings WHERE key='app'`).Scan(&enabled, &lang)
	if err != nil || !enabled || lang != "ru" {
		t.Fatalf("settings: %v %s %v", enabled, lang, err)
	}
	if _, err = s.db.Exec(`UPDATE settings SET value='{"generatedChatTitles":false}' WHERE key='app'; UPDATE threads SET title='New chat' WHERE id='first'`); err != nil {
		t.Fatal(err)
	}
	if err = migrateChatTitles(s.db); err != nil {
		t.Fatal(err)
	}
	var title string
	err = s.db.QueryRow(`SELECT title, json_extract(value,'$.generatedChatTitles') FROM threads,settings WHERE id='first' AND key='app'`).Scan(&title, &enabled)
	if err != nil || enabled || title != "New chat" {
		t.Fatalf("second pass: %q %v %v", title, enabled, err)
	}
}

func TestChatTitleLength(t *testing.T) {
	if got := model.ChatTitle(strings.Repeat("я", 71)); got != strings.Repeat("я", 69)+"…" {
		t.Fatal(got)
	}
}

func TestDefaultChatTitles(t *testing.T) {
	for _, title := range []string{"", " ", "New chat", "New thread", "Codex Chat", "Claude Chat", "Antigravity Chat"} {
		if !model.IsDefaultChatTitle(title) {
			t.Errorf("%q is a default title", title)
		}
	}
	for _, title := range []string{"Codex Chat export", "Chat", "Fix login"} {
		if model.IsDefaultChatTitle(title) {
			t.Errorf("%q is a user title", title)
		}
	}
}
