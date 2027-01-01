package remote

import (
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func TestApplicationGrant(t *testing.T) {
	db := database(t)
	p, err := newPairing(db, "https://phone.example")
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	now := time.Now()
	p.now = func() time.Time { return now }
	i := mustPanel(t, p, "issue", store.ApplicationScope).Invite
	if strings.Contains(i.Link, "|") || !strings.HasPrefix(i.Link, p.origin+"/#v4.") {
		t.Fatal("unsafe QR syntax")
	}
	now = now.Add(55 * time.Second)
	ticket, _, err := p.claim(i.secret, "iPhone")
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(65 * time.Second)
	req := mustPanel(t, p, "status", "").Invite
	if req == nil || req.Link != "" || req.Project != store.ApplicationScope {
		t.Fatal("pending approval expired or disclosed")
	}
	mustPanel(t, p, "approve", req.ID)
	key, status := p.finish(ticket)
	if status != 200 {
		t.Fatal(status)
	}
	s := p.sessions[key]
	if s.can(ControlAgent) || s.can(Git) || s.can(WriteFiles) || s.Input {
		t.Fatal("implicit privilege")
	}
	view, err := db.ReaderProject(t.Context(), s.Project)
	if err != nil || len(view.Chats) != 4 || len(view.Projects) != 3 {
		t.Fatal(len(view.Chats), len(view.Projects), err)
	}
	for _, id := range []string{"chat-a", "chat-b", "chat-task", "scratch"} {
		if _, err := db.SyncProjectChat(t.Context(), s.Project, id, 0); err != nil {
			t.Fatal(id, err)
		}
		if id != "chat-a" {
			if _, err := db.SyncProjectChat(t.Context(), "a", id, 0); err == nil {
				t.Fatal("single project scope widened", id)
			}
		}
	}
	if _, err := (scope{db, store.ApplicationScope, "chat-b"}).sync(t.Context(), Grants{"a": Read}, 0); err == nil {
		t.Fatal("injected global scope")
	}
	if err := db.RemoveProject("b"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.SyncProjectChat(t.Context(), s.Project, "chat-b", 0); err == nil {
		t.Fatal("hidden project")
	}
}
