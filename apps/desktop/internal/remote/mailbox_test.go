package remote

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/btcsuite/btcd/btcec/v2/schnorr"
	"github.com/coder/websocket"
)

type note struct {
	ID        string     `json:"id"`
	Author    string     `json:"pubkey"`
	Created   int64      `json:"created_at"`
	Kind      int        `json:"kind"`
	Tags      [][]string `json:"tags"`
	Content   string     `json:"content"`
	Signature string     `json:"sig"`
}

type testRelay struct {
	url    string
	refuse atomic.Bool
	mu     sync.Mutex
	notes  map[string]note
	count  int
}

func startRelay(t *testing.T) *testRelay {
	r := &testRelay{notes: map[string]note{}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		ws, err := websocket.Accept(w, req, nil)
		if err != nil {
			return
		}
		defer ws.CloseNow()
		for {
			_, raw, err := ws.Read(req.Context())
			if err != nil {
				return
			}
			var parts []json.RawMessage
			var n note
			if json.Unmarshal(raw, &parts) != nil || json.Unmarshal(parts[1], &n) != nil {
				t.Error("malformed event")
				return
			}
			body, _ := json.Marshal([]any{0, n.Author, n.Created, n.Kind, n.Tags, n.Content})
			id := sha256.Sum256(body)
			author, _ := hex.DecodeString(n.Author)
			signature, _ := hex.DecodeString(n.Signature)
			key, err := schnorr.ParsePubKey(author)
			parsed, e := schnorr.ParseSignature(signature)
			if err != nil || e != nil || n.ID != hex.EncodeToString(id[:]) || !parsed.Verify(id[:], key) {
				t.Error("invalid signature")
			}
			accepted := !r.refuse.Load()
			r.mu.Lock()
			if old := r.notes[n.Tags[0][1]]; accepted && n.Created > old.Created {
				r.notes[n.Tags[0][1]] = n
				r.count++
			}
			r.mu.Unlock()
			reply, _ := json.Marshal([]any{"OK", n.ID, accepted, ""})
			ws.Write(req.Context(), websocket.MessageText, reply)
		}
	}))
	t.Cleanup(server.Close)
	r.url = "ws" + strings.TrimPrefix(server.URL, "http")
	return r
}

func (r *testRelay) origin(t *testing.T, secret string) string {
	t.Helper()
	box, _ := mailboxKey(secret, "box", 16)
	key, _ := mailboxKey(secret, "content", 32)
	name := hex.EncodeToString(box)
	r.mu.Lock()
	n, ok := r.notes[name]
	r.mu.Unlock()
	if !ok {
		return ""
	}
	raw, _ := base64.StdEncoding.DecodeString(n.Content)
	block, _ := aes.NewCipher(key)
	aead, _ := cipher.NewGCM(block)
	body, err := aead.Open(nil, raw[:12], raw[12:], []byte(name))
	if err != nil {
		t.Fatal(err)
	}
	var value struct{ Origin string }
	json.Unmarshal(body, &value)
	return value.Origin
}

func eventually(t *testing.T, what string, check func() bool) {
	t.Helper()
	until := time.Now().Add(5 * time.Second)
	for !check() {
		if time.Now().After(until) {
			t.Fatal(what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestMailboxDelivery(t *testing.T) {
	good, broken := startRelay(t), startRelay(t)
	broken.refuse.Store(true)
	var origin atomic.Value
	origin.Store("https://one.trycloudflare.com")
	box := newMailbox([]string{good.url, broken.url, "ws://127.0.0.1:1"}, func() (string, []string) {
		return origin.Load().(string), []string{"first", "second"}
	})
	defer box.close()
	eventually(t, "first address", func() bool { return good.origin(t, "second") == "https://one.trycloudflare.com" })
	for range 5 {
		box.notify()
		time.Sleep(10 * time.Millisecond)
	}
	good.mu.Lock()
	count := good.count
	for _, n := range good.notes {
		if strings.Contains(n.Content, "trycloudflare") || n.Kind != noteKind {
			t.Error("exposed address")
		}
	}
	good.mu.Unlock()
	if count != 2 {
		t.Fatal("repeated notes", count)
	}
	origin.Store("https://two.trycloudflare.com")
	box.notify()
	eventually(t, "changed address", func() bool { return good.origin(t, "first") == "https://two.trycloudflare.com" })
	if broken.origin(t, "first") != "" {
		t.Fatal("refused note stored")
	}
}

func TestPersistentDeviceAndAddress(t *testing.T) {
	relay := startRelay(t)
	t.Setenv("SOVIFF_REMOTE_RELAYS", relay.url)
	t.Setenv("SOVIFF_REMOTE_CLIENT_ORIGIN", "https://client.example")
	db := database(t)
	vault := &deviceFixture{}
	source := Source{State: filepath.Join(t.TempDir(), "remote.json")}
	var address atomic.Value
	address.Store("https://one.trycloudflare.com")
	launch := func() *Manager {
		m := NewManager(db, nil, nil, nil, vault, source)
		m.mu.Lock()
		m.prepare = func(context.Context, func(int)) (string, error) { return "test", nil }
		m.probe = func(context.Context, string, string) bool { return true }
		m.connect = func(ctx context.Context, _, _ string, origins chan<- string) error {
			select {
			case origins <- address.Load().(string):
			case <-ctx.Done():
			}
			<-ctx.Done()
			return ctx.Err()
		}
		m.mu.Unlock()
		t.Cleanup(m.Close)
		return m
	}
	m := launch()
	if _, err := m.command(t.Context(), "issue", "a"); err == nil {
		t.Fatal("QR while access is off")
	}
	m.start()
	s, err := m.command(t.Context(), "issue", "a")
	if err != nil || !strings.HasPrefix(s.Invite.Link, "https://client.example/#v4.") {
		t.Fatal(s.Invite, err)
	}
	waitState(t, m, "ready", 2*time.Second)
	eventually(t, "invitation address", func() bool { return relay.origin(t, s.Invite.secret) == "https://one.trycloudflare.com" })
	m.mu.Lock()
	p := m.current.server.pair.Load()
	m.mu.Unlock()
	ticket, _, err := p.claim(s.Invite.secret, "phone")
	if err != nil {
		t.Fatal(err)
	}
	mustPanel(t, p, "approve", p.invite.ID)
	key, status := p.finish(ticket)
	if status != 200 {
		t.Fatal(status)
	}
	eventually(t, "device address", func() bool { return relay.origin(t, key) == "https://one.trycloudflare.com" })
	m.Close()
	if saved, _ := source.readState(); !saved.Enabled {
		t.Fatal("quitting turned access off")
	}
	time.Sleep(1100 * time.Millisecond)
	address.Store("https://two.trycloudflare.com")
	source.writeState(savedState{})
	m = launch()
	eventually(t, "saved device", func() bool {
		s, err := m.command(t.Context(), "status", "")
		return err == nil && len(s.Devices) == 1
	})
	m.start()
	waitState(t, m, "ready", 2*time.Second)
	eventually(t, "address after restart", func() bool { return relay.origin(t, key) == "https://two.trycloudflare.com" })
	s, _ = m.command(t.Context(), "status", "")
	if s, err = m.command(t.Context(), "revoke", s.Devices[0].ID); err != nil || len(s.Devices) != 0 || strings.Contains(vault.raw, key) {
		t.Fatal("device not revoked", err)
	}
	m.stop(false)
	if saved, _ := source.readState(); saved.Enabled {
		t.Fatal("access stays enabled")
	}
}

func TestTunnelRestartsItself(t *testing.T) {
	m := testManager(database(t))
	defer m.Close()
	m.retryInterval = time.Millisecond
	m.retryBase = 20 * time.Millisecond
	m.probe = func(context.Context, string, string) bool { return true }
	var runs atomic.Int32
	m.connect = func(ctx context.Context, _, _ string, origins chan<- string) error {
		if runs.Add(1) <= connectAttempts {
			return errors.New("offline")
		}
		select {
		case origins <- "https://back.trycloudflare.com":
		case <-ctx.Done():
		}
		<-ctx.Done()
		return ctx.Err()
	}
	m.start()
	eventually(t, "automatic restart", func() bool {
		s, err := m.command(t.Context(), "status", "")
		return err == nil && s.State == "ready"
	})
	m.stop(false)
	before := runs.Load()
	time.Sleep(60 * time.Millisecond)
	if runs.Load() != before {
		t.Fatal("restarted after being turned off")
	}
}

func TestLockedDevicesAreKept(t *testing.T) {
	vault := &lockedVault{}
	p := newRegistry(database(t))
	p.vault = vault
	p.restore()
	if p.saveDevices("") == nil || vault.saved {
		t.Fatal("overwrote unavailable devices")
	}
}

type lockedVault struct{ saved bool }

func (*lockedVault) HasDevices(context.Context, string) bool { return true }
func (*lockedVault) LoadDevices(context.Context, string) (string, error) {
	return "", errors.New("locked")
}
func (v *lockedVault) SaveDevices(context.Context, string, string) error { v.saved = true; return nil }
