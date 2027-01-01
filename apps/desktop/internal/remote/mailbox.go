package remote

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/btcsuite/btcd/btcec/v2"
	"github.com/btcsuite/btcd/btcec/v2/schnorr"
	"github.com/coder/websocket"
)

const (
	noteKind     = 31893
	noteTTL      = 7 * 24 * time.Hour
	noteRefresh  = 12 * time.Hour
	relayTimeout = 12 * time.Second
	relayBackoff = 20 * time.Second
	relayMaxWait = 30 * time.Minute
)

//go:embed relays.json
var relayList []byte

func defaultRelays() []string {
	if value := os.Getenv("SOVIFF_REMOTE_RELAYS"); value != "" {
		return strings.Split(value, ",")
	}
	var relays []string
	if json.Unmarshal(relayList, &relays) != nil {
		return nil
	}
	return relays
}

func mailboxKey(secret, purpose string, size int) ([]byte, error) {
	return hkdf.Key(sha256.New, []byte(secret), nil, "Soviff mailbox "+purpose, size)
}

func sealNote(secret, origin string, at time.Time) ([]byte, string, error) {
	writer, err := mailboxKey(secret, "writer", 32)
	if err != nil {
		return nil, "", err
	}
	box, err := mailboxKey(secret, "box", 16)
	if err != nil {
		return nil, "", err
	}
	content, err := mailboxKey(secret, "content", 32)
	if err != nil {
		return nil, "", err
	}
	block, err := aes.NewCipher(content)
	if err != nil {
		return nil, "", err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, "", err
	}
	name := hex.EncodeToString(box)
	body, err := json.Marshal(map[string]any{"origin": origin, "time": at.UnixMilli()})
	if err != nil {
		return nil, "", err
	}
	nonce := make([]byte, aead.NonceSize())
	rand.Read(nonce)
	text := base64.StdEncoding.EncodeToString(aead.Seal(nonce, nonce, body, []byte(name)))
	key, public := btcec.PrivKeyFromBytes(writer)
	author := hex.EncodeToString(schnorr.SerializePubKey(public))
	tags := [][]string{{"d", name}, {"expiration", strconv.FormatInt(at.Add(noteTTL).Unix(), 10)}}
	raw, err := json.Marshal([]any{0, author, at.Unix(), noteKind, tags, text})
	if err != nil {
		return nil, "", err
	}
	id := sha256.Sum256(raw)
	signature, err := schnorr.Sign(key, id[:])
	if err != nil {
		return nil, "", err
	}
	event := map[string]any{"id": hex.EncodeToString(id[:]), "pubkey": author, "created_at": at.Unix(), "kind": noteKind, "tags": tags, "content": text, "sig": hex.EncodeToString(signature.Serialize())}
	message, err := json.Marshal([]any{"EVENT", event})
	return message, hex.EncodeToString(id[:]), err
}

type delivery struct {
	origin string
	at     time.Time
}

type relayState struct {
	url       string
	delivered map[string]delivery
	failures  int
	next      time.Time
}

type mailbox struct {
	relays  []*relayState
	targets func() (string, []string)
	wake    chan struct{}
	done    chan struct{}
	cancel  context.CancelFunc
}

func newMailbox(urls []string, targets func() (string, []string)) *mailbox {
	ctx, cancel := context.WithCancel(context.Background())
	m := &mailbox{targets: targets, wake: make(chan struct{}, 1), done: make(chan struct{}), cancel: cancel}
	for _, url := range urls {
		m.relays = append(m.relays, &relayState{url: url, delivered: map[string]delivery{}})
	}
	go m.run(ctx)
	return m
}

func (m *mailbox) notify() {
	if m == nil {
		return
	}
	select {
	case m.wake <- struct{}{}:
	default:
	}
}

func (m *mailbox) close() {
	if m == nil {
		return
	}
	m.cancel()
	<-m.done
}

func (m *mailbox) run(ctx context.Context) {
	defer close(m.done)
	ticker := time.NewTicker(relayBackoff)
	defer ticker.Stop()
	for {
		origin, keys := m.targets()
		if origin != "" && len(keys) > 0 {
			var group sync.WaitGroup
			for _, relay := range m.relays {
				group.Go(func() { relay.publish(ctx, origin, keys) })
			}
			group.Wait()
		}
		select {
		case <-ctx.Done():
			return
		case <-m.wake:
		case <-ticker.C:
		}
	}
}

func (r *relayState) publish(parent context.Context, origin string, keys []string) {
	now := time.Now()
	due := []string{}
	current := map[string]bool{}
	for _, key := range keys {
		current[key] = true
		last, known := r.delivered[key]
		if !known || last.origin != origin || now.Sub(last.at) > noteRefresh {
			due = append(due, key)
		}
	}
	for key := range r.delivered {
		if !current[key] {
			delete(r.delivered, key)
		}
	}
	if len(due) == 0 || now.Before(r.next) {
		return
	}
	ctx, cancel := context.WithTimeout(parent, relayTimeout)
	defer cancel()
	if err := r.send(ctx, origin, due); err != nil {
		if parent.Err() == nil {
			r.next = time.Now().Add(min(relayMaxWait, relayBackoff<<min(r.failures, 8)))
			r.failures++
		}
		return
	}
	r.failures = 0
}

func (r *relayState) send(ctx context.Context, origin string, keys []string) error {
	ws, _, err := websocket.Dial(ctx, r.url, nil)
	if err != nil {
		return err
	}
	defer ws.CloseNow()
	ws.SetReadLimit(65536)
	waiting := map[string]string{}
	moments := map[string]time.Time{}
	for _, key := range keys {
		at := time.Now()
		if last := r.delivered[key].at; !at.Truncate(time.Second).After(last) {
			at = last.Truncate(time.Second).Add(time.Second)
		}
		message, id, err := sealNote(key, origin, at)
		if err != nil {
			return err
		}
		if err := ws.Write(ctx, websocket.MessageText, message); err != nil {
			return err
		}
		waiting[id] = key
		moments[key] = at
	}
	refused := false
	for len(waiting) > 0 {
		_, raw, err := ws.Read(ctx)
		if err != nil {
			return err
		}
		var reply []json.RawMessage
		var kind, id string
		var accepted bool
		if json.Unmarshal(raw, &reply) != nil || len(reply) < 3 || json.Unmarshal(reply[0], &kind) != nil || kind != "OK" || json.Unmarshal(reply[1], &id) != nil || json.Unmarshal(reply[2], &accepted) != nil {
			continue
		}
		key, ok := waiting[id]
		if !ok {
			continue
		}
		delete(waiting, id)
		if accepted {
			r.delivered[key] = delivery{origin, moments[key]}
		} else {
			refused = true
		}
	}
	if refused {
		return errors.New("relay refused a note")
	}
	return nil
}
