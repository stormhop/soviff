package remote

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func unbase(t *testing.T, value string) []byte {
	t.Helper()
	raw, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestPushEncryptionMatchesStandard(t *testing.T) {
	sender, err := ecdh.P256().NewPrivateKey(unbase(t, "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"))
	if err != nil {
		t.Fatal(err)
	}
	body, err := sealPush(unbase(t, "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"), unbase(t, "BTBZMqHH6r4Tts7J_aSIgg"), []byte("When I grow up, I want to be a watermelon"), unbase(t, "DGv6ra1nlYgDCS1FRnbzlw"), sender)
	if err != nil {
		t.Fatal(err)
	}
	want := "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
	if base64.RawURLEncoding.EncodeToString(body) != want {
		t.Fatal("unexpected ciphertext")
	}
}

func TestPushAddresses(t *testing.T) {
	for endpoint, valid := range map[string]bool{
		"https://web.push.apple.com/abc":                          true,
		"https://fcm.googleapis.com/fcm/send/abc":                 true,
		"https://updates.push.services.mozilla.com/wpush/v2/abc":  true,
		"https://wns2.notify.windows.com/w/?token=abc":            true,
		"http://web.push.apple.com/abc":                           false,
		"https://web.push.apple.com:8443/abc":                     false,
		"https://user@web.push.apple.com/abc":                     false,
		"https://push.apple.com.example.test/abc":                 false,
		"https://fakepush.apple.com/abc":                          false,
		"https://127.0.0.1/abc":                                   false,
		"https://web.push.apple.com/" + strings.Repeat("a", 3000): false,
	} {
		if pushAddress(endpoint) != valid {
			t.Error(endpoint)
		}
	}
}

type pushPhone struct {
	key  *ecdh.PrivateKey
	auth []byte
}

func (p pushPhone) open(t *testing.T, body []byte) pushMessage {
	t.Helper()
	salt, sender, sealed := body[:16], body[21:86], body[86:]
	public, err := ecdh.P256().NewPublicKey(sender)
	if err != nil {
		t.Fatal(err)
	}
	shared, _ := p.key.ECDH(public)
	material, _ := hkdf.Key(sha256.New, shared, p.auth, "WebPush: info\x00"+string(p.key.PublicKey().Bytes())+string(sender), 32)
	key, _ := hkdf.Key(sha256.New, material, salt, "Content-Encoding: aes128gcm\x00", 16)
	nonce, _ := hkdf.Key(sha256.New, material, salt, "Content-Encoding: nonce\x00", 12)
	block, _ := aes.NewCipher(key)
	aead, _ := cipher.NewGCM(block)
	text, err := aead.Open(nil, nonce, sealed, nil)
	if err != nil {
		t.Fatal(err)
	}
	var message pushMessage
	if err := json.Unmarshal(text[:len(text)-1], &message); err != nil {
		t.Fatal(err)
	}
	return message
}

type pushService struct {
	status   chan int
	messages chan *http.Request
	bodies   chan []byte
}

func (s pushService) RoundTrip(r *http.Request) (*http.Response, error) {
	body, _ := io.ReadAll(r.Body)
	status := 201
	select {
	case status = <-s.status:
	default:
	}
	s.messages <- r
	s.bodies <- body
	return &http.Response{StatusCode: status, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
}

func TestPhoneNotifications(t *testing.T) {
	db := database(t)
	p, err := newPairing(db, "https://example.com")
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	service := pushService{make(chan int, 4), make(chan *http.Request, 8), make(chan []byte, 8)}
	p.pushClient = pushClient(service)
	p.alertDelay = 20 * time.Millisecond
	vault := &deviceFixture{}
	p.vault, p.vaultScope = vault, "test"
	i := mustPanel(t, p, "issue", store.ApplicationScope).Invite
	ticket, _, err := p.claim(i.secret, "phone")
	if err != nil {
		t.Fatal(err)
	}
	mustPanel(t, p, "approve", p.invite.ID)
	key, _ := p.finish(ticket)
	s := p.sessions[key]
	h := handler{db: db, pair: p}
	call := func(method, body string, want int) map[string]any {
		t.Helper()
		r := httptest.NewRequest(method, "/v1/push", strings.NewReader(body))
		r.AddCookie(&http.Cookie{Name: sessionName, Value: key})
		r.Header.Set("X-Soviff-Remote", "1")
		r.Header.Set("Origin", p.origin)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatal(method, body, w.Code)
		}
		result := map[string]any{}
		if want == 200 && json.Unmarshal(w.Body.Bytes(), &result) != nil {
			t.Fatal("unexpected response")
		}
		return result
	}
	public := call("GET", "", 200)["key"].(string)
	if public == "" || public != call("GET", "", 200)["key"] {
		t.Fatal("unstable key")
	}
	private, _ := ecdh.P256().GenerateKey(rand.Reader)
	phone := pushPhone{private, make([]byte, 16)}
	rand.Read(phone.auth)
	subscription := func(endpoint string, confirm bool) string {
		raw, _ := json.Marshal(map[string]any{"endpoint": endpoint, "client": base64.RawURLEncoding.EncodeToString(private.PublicKey().Bytes()), "auth": base64.RawURLEncoding.EncodeToString(phone.auth), "confirm": confirm})
		return string(raw)
	}
	call("POST", subscription("https://internal.example/hook", true), 400)
	const endpoint = "https://web.push.apple.com/device"
	if call("POST", subscription(endpoint, true), 200)["sent"] != true {
		t.Fatal("confirmation was not sent")
	}
	request := <-service.messages
	if message := phone.open(t, <-service.bodies); message.Kind != "ready" || message.Thread != "" {
		t.Fatal(message)
	}
	token := strings.Split(strings.TrimSuffix(strings.TrimPrefix(request.Header.Get("Authorization"), "vapid t="), ", k="+public), ".")
	verifier, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), unbase(t, public))
	if err != nil || len(token) != 3 {
		t.Fatal("unexpected authorization")
	}
	digest, signature := sha256.Sum256([]byte(token[0]+"."+token[1])), unbase(t, token[2])
	if !ecdsa.Verify(verifier, digest[:], new(big.Int).SetBytes(signature[:32]), new(big.Int).SetBytes(signature[32:])) {
		t.Fatal("invalid signature")
	}
	if !strings.Contains(string(unbase(t, token[1])), `"aud":"https://web.push.apple.com"`) {
		t.Fatal("unexpected audience")
	}
	if !strings.Contains(vault.raw, endpoint) || strings.Contains(mustJSONPanel(t, p), endpoint) {
		t.Fatal("subscription must be saved and hidden from the panel")
	}

	sharing := true
	gate := make(chan struct{}, 1)
	p.watchAlerts(func() bool {
		gate <- struct{}{}
		defer func() { <-gate }()
		return sharing
	})
	hide := func(hidden bool) {
		p.mu.Lock()
		s.Last = time.Now()
		if hidden {
			s.Last = s.Last.Add(-time.Minute)
		}
		p.mu.Unlock()
	}
	ask := func(id, thread string) {
		t.Helper()
		if _, err := db.RequestApproval(model.Approval{ID: id, ThreadID: thread, Kind: "command", Summary: "private command"}); err != nil {
			t.Fatal(err)
		}
	}
	silent := func(reason string) {
		t.Helper()
		select {
		case <-service.messages:
			t.Fatal("unexpected notification: " + reason)
		case <-time.After(150 * time.Millisecond):
		}
	}
	hide(true)
	ask("first", "chat-a")
	select {
	case request = <-service.messages:
	case <-time.After(5 * time.Second):
		t.Fatal("no notification")
	}
	body := <-service.bodies
	if message := phone.open(t, body); message != (pushMessage{"approval", "chat-a"}) || request.Header.Get("Topic") == "" || strings.Contains(string(body), "private") {
		t.Fatal(message)
	}
	hide(false)
	ask("visible", "chat-b")
	silent("the phone is open")
	hide(true)
	p.mu.Lock()
	p.alertDelay = 100 * time.Millisecond
	p.mu.Unlock()
	ask("answered", "scratch")
	if _, _, err := db.ResolveApproval("answered", "allow"); err != nil {
		t.Fatal(err)
	}
	silent("already answered")
	if _, err := db.ChangeThreadAttention("chat-b", "mute"); err != nil {
		t.Fatal(err)
	}
	ask("muted", "chat-b")
	silent("muted chat")
	gate <- struct{}{}
	sharing = false
	<-gate
	ask("off", "scratch")
	silent("remote access is off")
	gate <- struct{}{}
	sharing = true
	<-gate
	service.status <- http.StatusGone
	ask("gone", "chat-a")
	<-service.messages
	<-service.bodies
	deadline := time.Now().Add(3 * time.Second)
	for call("GET", "", 200)["endpoint"] != "" {
		if time.Now().After(deadline) {
			t.Fatal("expired subscription kept")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if strings.Contains(vault.raw, endpoint) {
		t.Fatal("expired subscription saved")
	}
	call("POST", subscription(endpoint, false), 200)
	silent("no confirmation requested")
	call("POST", `{"endpoint":""}`, 200)
	if call("GET", "", 200)["endpoint"] != "" {
		t.Fatal("subscription kept")
	}
}

func mustJSONPanel(t *testing.T, p *pairing) string {
	t.Helper()
	raw, err := json.Marshal(mustPanel(t, p, "status", ""))
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}
