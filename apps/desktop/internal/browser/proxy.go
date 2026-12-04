package browser

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	_ "embed"
	"encoding/hex"
	"errors"
	"fmt"
	"html"
	"io"
	"mime"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed picker.js
var picker string

type Session struct {
	ID     string `json:"id"`
	Origin string `json:"origin"`
}
type Manager struct {
	mu      sync.Mutex
	servers map[string]*http.Server
}

func ParseAddress(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, errors.New("Enter a localhost HTTP or HTTPS address")
	}
	switch strings.ToLower(u.Hostname()) {
	case "localhost", "127.0.0.1", "::1":
	default:
		return nil, errors.New("Enter a localhost HTTP or HTTPS address")
	}
	port := u.Port()
	if port == "" {
		port = "80"
		if u.Scheme == "https" {
			port = "443"
		}
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return nil, errors.New("Invalid localhost port")
	}
	u.Host = net.JoinHostPort(strings.ToLower(u.Hostname()), strconv.Itoa(n))
	return u, nil
}
func (m *Manager) Open(raw, appHost string) (Session, error) {
	u, err := ParseAddress(raw)
	if err != nil {
		return Session{}, err
	}
	port := u.Port()
	_, appPort, _ := net.SplitHostPort(appHost)
	if port == appPort {
		return Session{}, errors.New("This port serves Hunklo")
	}
	host := "127.0.0.1"
	if u.Hostname() == "::1" {
		host = "::1"
	}
	upstream := &url.URL{Scheme: u.Scheme, Host: net.JoinHostPort(host, port)}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.servers == nil {
		m.servers = map[string]*http.Server{}
	}
	for _, srv := range m.servers {
		_, p, _ := net.SplitHostPort(srv.Addr)
		if p == port {
			return Session{}, errors.New("This port serves a browser preview")
		}
	}
	if len(m.servers) >= 64 {
		return Session{}, errors.New("Too many open previews")
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return Session{}, err
	}
	var secret [24]byte
	rand.Read(secret[:])
	session := Session{ID: hex.EncodeToString(secret[:]), Origin: "http://" + listener.Addr().String()}
	server := &http.Server{Addr: listener.Addr().String(), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, Handler: handler(session, upstream, u.Host)}
	m.servers[session.ID] = server
	go server.Serve(listener)
	return session, nil
}
func (m *Manager) Close(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for key, srv := range m.servers {
		if id == "" || key == id {
			srv.Close()
			delete(m.servers, key)
		}
	}
}

type bootstrapKey struct{}

func handler(s Session, target *url.URL, originalHost string) http.Handler {
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	site := url.URL{Host: originalHost}
	transport := &http.Transport{DisableCompression: true, DisableKeepAlives: true, ResponseHeaderTimeout: 20 * time.Second, TLSClientConfig: &tls.Config{ServerName: site.Hostname()}, DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
		conn, err := dialer.DialContext(ctx, network, target.Host)
		if err != nil && site.Hostname() == "localhost" {
			return dialer.DialContext(ctx, "tcp6", net.JoinHostPort("::1", target.Port()))
		}
		return conn, err
	}}
	proxy := &httputil.ReverseProxy{Transport: transport, Rewrite: func(p *httputil.ProxyRequest) {
		p.SetURL(target)
		p.Out.Host = originalHost
		for _, key := range []string{"Cookie", "Authorization", "Proxy-Authorization", "Referer", "Accept-Encoding"} {
			p.Out.Header.Del(key)
		}
	}, ModifyResponse: func(r *http.Response) error {
		for _, key := range []string{"Set-Cookie", "Access-Control-Allow-Origin", "Access-Control-Allow-Credentials", "Service-Worker-Allowed", "Clear-Site-Data"} {
			r.Header.Del(key)
		}
		r.Header.Set("Cache-Control", "no-store")
		r.Header.Set("Referrer-Policy", "same-origin")
		if redirect := r.Header.Get("Location"); redirect != "" {
			dest, err := r.Request.URL.Parse(redirect)
			if err != nil {
				return err
			}
			if dest.Scheme == target.Scheme && (dest.Host == target.Host || dest.Host == originalHost) {
				dest.Host = ""
				dest.Scheme = ""
				r.Header.Set("Location", s.Origin+dest.RequestURI())
				if r.Request.Context().Value(bootstrapKey{}) == true {
					q := dest.Query()
					q.Set("__hunklo_preview", s.ID)
					dest.RawQuery = q.Encode()
					r.Header.Set("Location", s.Origin+dest.RequestURI())
				}
			} else {
				r.Body.Close()
				r.StatusCode = http.StatusOK
				r.Header.Del("Location")
				r.Header.Set("Content-Type", "text/html; charset=utf-8")
				replaceBody(r, []byte(`<a href="`+html.EscapeString(dest.String())+`">Open redirect destination</a>`))
			}
		}
		media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if media != "text/html" || r.StatusCode == http.StatusNotModified || r.Request.Method == "HEAD" {
			return nil
		}
		if r.Header.Get("Content-Encoding") != "" {
			return errors.New("Compressed preview HTML is unsupported")
		}
		data, err := io.ReadAll(io.LimitReader(r.Body, (8<<20)+1))
		r.Body.Close()
		if err != nil {
			return err
		}
		if len(data) > 8<<20 {
			return errors.New("Preview HTML exceeds 8 MiB")
		}
		index := 0
		if end := bytes.IndexByte(data, '>'); end >= 0 && strings.HasPrefix(strings.ToLower(strings.TrimSpace(string(data[:end]))), "<!doctype") {
			index = end + 1
		}
		script := []byte("<script>" + picker + "</script>")
		replaceBody(r, bytes.Join([][]byte{data[:index], script, data[index:]}, nil))
		return nil
	}}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if "http://"+r.Host != s.Origin {
			http.Error(w, "Invalid preview host", 403)
			return
		}
		origin := r.Header.Get("Origin")
		ref, _ := url.Parse(r.Referer())
		localRef := ref != nil && ref.Scheme+"://"+ref.Host == s.Origin
		q := r.URL.Query()
		bootstrap := q.Get("__hunklo_preview") == s.ID && r.Method == "GET"
		if (!bootstrap && !localRef && origin != s.Origin) || (origin != "" && origin != s.Origin && !bootstrap) || r.Header.Get("Service-Worker") != "" {
			http.Error(w, "Preview request rejected", 403)
			return
		}
		if bootstrap {
			r = r.WithContext(context.WithValue(r.Context(), bootstrapKey{}, true))
			q.Del("__hunklo_preview")
			r.URL.RawQuery = q.Encode()
		}
		proxy.ServeHTTP(w, r)
	})
}
func replaceBody(r *http.Response, b []byte) {
	r.Body = io.NopCloser(bytes.NewReader(b))
	r.ContentLength = int64(len(b))
	r.Header.Set("Content-Length", fmt.Sprint(len(b)))
	r.Header.Del("ETag")
}
