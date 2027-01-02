package remote

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	pushSubject  = "https://github.com/stormhop/tovvu"
	pushLifetime = 12 * time.Hour
	pushLimit    = 2048
)

var errPushGone = errors.New("push subscription is no longer valid")
var errPushRejected = errors.New("push service rejected the message")

type pushTarget struct {
	Key      string `json:"key"`
	Endpoint string `json:"endpoint,omitempty"`
	Client   string `json:"client,omitempty"`
	Auth     string `json:"auth,omitempty"`
}

type pushMessage struct {
	Kind   string `json:"kind"`
	Thread string `json:"thread,omitempty"`
}

func pushAddress(endpoint string) bool {
	u, err := url.Parse(endpoint)
	if err != nil || len(endpoint) > pushLimit || u.Scheme != "https" || u.User != nil || u.Port() != "" || u.Fragment != "" {
		return false
	}
	host := strings.ToLower(u.Host)
	return host == "fcm.googleapis.com" || host == "updates.push.services.mozilla.com" ||
		strings.HasSuffix(host, ".push.apple.com") || strings.HasSuffix(host, ".notify.windows.com")
}

func pushClient(transport http.RoundTripper) *http.Client {
	return &http.Client{Transport: transport, Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func newPushKey() (string, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return "", err
	}
	raw, err := key.Bytes()
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

func (t pushTarget) signer() (*ecdsa.PrivateKey, string, error) {
	raw, err := base64.RawURLEncoding.DecodeString(t.Key)
	if err != nil {
		return nil, "", err
	}
	key, err := ecdsa.ParseRawPrivateKey(elliptic.P256(), raw)
	if err != nil {
		return nil, "", err
	}
	public, err := key.PublicKey.Bytes()
	if err != nil {
		return nil, "", err
	}
	return key, base64.RawURLEncoding.EncodeToString(public), nil
}

func (t pushTarget) valid() bool {
	if !pushAddress(t.Endpoint) {
		return false
	}
	client, err := base64.RawURLEncoding.DecodeString(t.Client)
	if err != nil {
		return false
	}
	if _, err = ecdh.P256().NewPublicKey(client); err != nil {
		return false
	}
	auth, err := base64.RawURLEncoding.DecodeString(t.Auth)
	return err == nil && len(auth) == 16
}

func sealPush(client, auth, text, salt []byte, sender *ecdh.PrivateKey) ([]byte, error) {
	receiver, err := ecdh.P256().NewPublicKey(client)
	if err != nil {
		return nil, err
	}
	shared, err := sender.ECDH(receiver)
	if err != nil {
		return nil, err
	}
	public := sender.PublicKey().Bytes()
	material, err := hkdf.Key(sha256.New, shared, auth, "WebPush: info\x00"+string(client)+string(public), 32)
	if err != nil {
		return nil, err
	}
	key, err := hkdf.Key(sha256.New, material, salt, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, err
	}
	nonce, err := hkdf.Key(sha256.New, material, salt, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	body := append([]byte{}, salt...)
	body = binary.BigEndian.AppendUint32(body, 4096)
	body = append(body, byte(len(public)))
	body = append(body, public...)
	return aead.Seal(body, nonce, append(bytes.Clone(text), 2), nil), nil
}

func (t pushTarget) authorization(now time.Time) (string, error) {
	key, public, err := t.signer()
	if err != nil {
		return "", err
	}
	u, err := url.Parse(t.Endpoint)
	if err != nil {
		return "", err
	}
	claims, err := json.Marshal(map[string]any{"aud": "https://" + u.Host, "exp": now.Add(pushLifetime).Unix(), "sub": pushSubject})
	if err != nil {
		return "", err
	}
	token := base64.RawURLEncoding.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`)) + "." + base64.RawURLEncoding.EncodeToString(claims)
	digest := sha256.Sum256([]byte(token))
	r, s, err := ecdsa.Sign(rand.Reader, key, digest[:])
	if err != nil {
		return "", err
	}
	signature := append(r.FillBytes(make([]byte, 32)), s.FillBytes(make([]byte, 32))...)
	return "vapid t=" + token + "." + base64.RawURLEncoding.EncodeToString(signature) + ", k=" + public, nil
}

func (t pushTarget) send(ctx context.Context, client *http.Client, message pushMessage, now time.Time) error {
	if !t.valid() {
		return errPushGone
	}
	receiver, _ := base64.RawURLEncoding.DecodeString(t.Client)
	auth, _ := base64.RawURLEncoding.DecodeString(t.Auth)
	text, err := json.Marshal(message)
	if err != nil {
		return err
	}
	sender, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	body, err := sealPush(receiver, auth, text, salt, sender)
	if err != nil {
		return err
	}
	authorization, err := t.authorization(now)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, "POST", t.Endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", authorization)
	request.Header.Set("Content-Encoding", "aes128gcm")
	request.Header.Set("Content-Type", "application/octet-stream")
	request.Header.Set("TTL", strconv.Itoa(int(pushLifetime.Seconds())))
	request.Header.Set("Urgency", "high")
	if message.Thread != "" {
		digest := sha256.Sum256([]byte(message.Thread))
		request.Header.Set("Topic", base64.RawURLEncoding.EncodeToString(digest[:24]))
	}
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
	switch {
	case response.StatusCode >= 200 && response.StatusCode < 300:
		return nil
	case response.StatusCode == http.StatusNotFound || response.StatusCode == http.StatusGone:
		return errPushGone
	case response.StatusCode == http.StatusTooManyRequests || response.StatusCode >= 500:
		return errors.New("push service is unavailable")
	}
	return errPushRejected
}

func (h handler) push(w http.ResponseWriter, r *http.Request, s *session) {
	if r.URL.RawQuery != "" {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	p := h.pair
	if r.Method == "GET" {
		p.mu.Lock()
		target := s.push
		p.mu.Unlock()
		if target.Key == "" {
			key, err := newPushKey()
			if err != nil {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			p.mu.Lock()
			if s.push.Key == "" {
				s.push.Key = key
			}
			target = s.push
			p.mu.Unlock()
		}
		_, public, err := target.signer()
		if err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"key": public, "endpoint": target.Endpoint})
		return
	}
	var input struct {
		Endpoint string `json:"endpoint"`
		Client   string `json:"client"`
		Auth     string `json:"auth"`
		Confirm  bool   `json:"confirm"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2*pushLimit))
	decoder.DisallowUnknownFields()
	if r.Header.Get("Content-Type") != "application/json" || decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	p.mu.Lock()
	next := pushTarget{Key: s.push.Key}
	if input.Endpoint != "" {
		next.Endpoint, next.Client, next.Auth = input.Endpoint, input.Client, input.Auth
		if next.Key == "" || !next.valid() {
			p.mu.Unlock()
			w.WriteHeader(http.StatusBadRequest)
			return
		}
	}
	previous := s.push
	s.push = next
	if s.ctx.Err() != nil || p.saveDevices("") != nil {
		s.push = previous
		p.mu.Unlock()
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	client := p.pushClient
	p.mu.Unlock()
	sent := next.Endpoint != ""
	if sent && input.Confirm {
		ctx, cancel := context.WithTimeout(r.Context(), 7*time.Second)
		defer cancel()
		err := next.send(ctx, client, pushMessage{Kind: "ready"}, p.now())
		if errors.Is(err, errPushGone) {
			p.dropPush(s, next.Endpoint)
		}
		sent = err == nil
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"sent": sent})
}

func (p *registry) dropPush(s *session, endpoint string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if s.push.Endpoint != endpoint {
		return
	}
	s.push = pushTarget{Key: s.push.Key}
	if s.ctx.Err() == nil {
		_ = p.saveDevices("")
	}
}
