package remote

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"aead.dev/minisign"
)

func signedRelease(t *testing.T, comment string, change func([]byte) []byte) (Source, *atomic.Int32) {
	t.Helper()
	public, private, err := minisign.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	var archive bytes.Buffer
	zip := gzip.NewWriter(&archive)
	io.WriteString(zip, strings.Repeat("connector", 9000))
	zip.Close()
	signed := minisign.NewReader(bytes.NewReader(archive.Bytes()))
	io.Copy(io.Discard, signed)
	signature := signed.SignWithComments(private, comment, "test")
	payload := archive.Bytes()
	if change != nil {
		payload = change(payload)
	}
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		switch r.URL.Path {
		case "/" + connectorName() + ".gz":
			w.Write(payload)
		case "/" + connectorName() + ".gz.minisig":
			w.Write(signature)
		default:
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(server.Close)
	key, err := public.MarshalText()
	if err != nil {
		t.Fatal(err)
	}
	return Source{Release: server.URL, PublicKey: string(key), Dir: filepath.Join(t.TempDir(), "connector"), Client: server.Client()}, &requests
}

func TestConnectorInstall(t *testing.T) {
	source, requests := signedRelease(t, connectorName()+".gz", nil)
	if !source.needsDownload() {
		t.Fatal("download not announced")
	}
	if err := os.MkdirAll(source.Dir, 0700); err != nil {
		t.Fatal(err)
	}
	old := filepath.Join(source.Dir, connectorPrefix+"old")
	if err := os.WriteFile(old, []byte("old"), 0700); err != nil {
		t.Fatal(err)
	}
	last := -1
	path, err := source.install(t.Context(), func(percent int) {
		if percent < last {
			t.Errorf("progress went from %d to %d", last, percent)
		}
		last = percent
	})
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil || len(data) != 81000 || last != 100 {
		t.Fatal("incomplete connector", len(data), last, err)
	}
	if entries, _ := os.ReadDir(source.Dir); len(entries) != 1 {
		t.Fatal("old connector or temporary files left behind")
	}
	count := requests.Load()
	if again, err := source.install(t.Context(), func(int) { t.Error("unexpected download") }); err != nil || again != path || requests.Load() != count {
		t.Fatal("installed connector was not reused", err)
	}
}

func TestConnectorInstallRejected(t *testing.T) {
	name := connectorName() + ".gz"
	for _, test := range []struct {
		name, comment string
		change        func([]byte) []byte
		want          error
	}{
		{"modified", name, func(b []byte) []byte { b = bytes.Clone(b); b[len(b)/2] ^= 1; return b }, errSignature},
		{"truncated", name, func(b []byte) []byte { return b[:len(b)/2] }, errSignature},
		{"other asset", "soviff-darwin-universal", nil, errSignature},
	} {
		t.Run(test.name, func(t *testing.T) {
			source, _ := signedRelease(t, test.comment, test.change)
			if _, err := source.install(t.Context(), func(int) {}); !errors.Is(err, test.want) {
				t.Fatal(err)
			}
			if entries, _ := os.ReadDir(source.Dir); len(entries) != 0 || !source.needsDownload() {
				t.Fatal("rejected files were kept")
			}
		})
	}
	source, _ := signedRelease(t, name, nil)
	source.Release += "/missing"
	if _, err := source.install(t.Context(), func(int) {}); !errors.Is(err, errDownload) {
		t.Fatal(err)
	}
}

func TestDownloadProgress(t *testing.T) {
	m := testManager(database(t))
	defer m.Close()
	m.startupTimeout = 200 * time.Millisecond
	m.probe = func(context.Context, string, string) bool { return true }
	release := make(chan struct{})
	m.prepare = func(ctx context.Context, progress func(int)) (string, error) {
		progress(40)
		select {
		case <-release:
		case <-ctx.Done():
			return "", ctx.Err()
		}
		return "/verified", nil
	}
	m.connect = func(ctx context.Context, path, _ string, origins chan<- string) error {
		if path != "/verified" {
			return errors.New("unexpected connector")
		}
		select {
		case origins <- "https://ready.trycloudflare.com":
		case <-ctx.Done():
		}
		<-ctx.Done()
		return ctx.Err()
	}
	m.start()
	time.Sleep(300 * time.Millisecond)
	s := waitState(t, m, "starting", time.Second)
	if s.Progress == nil || *s.Progress != 40 {
		t.Fatal("download progress missing")
	}
	close(release)
	if s = waitState(t, m, "ready", time.Second); s.Progress != nil {
		t.Fatal("stale progress")
	}
	m.stop(false)
	m.prepare = func(context.Context, func(int)) (string, error) { return "", errSignature }
	m.start()
	until := time.Now().Add(time.Second)
	for {
		s, err := m.command(t.Context(), "status", "")
		if err != nil {
			t.Fatal(err)
		}
		if s.State == "failed" {
			if s.Failure != "signature" {
				t.Fatal(s.Failure)
			}
			break
		}
		if time.Now().After(until) {
			t.Fatal(s.State)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestOriginWaitsForRegistration(t *testing.T) {
	input, output := io.Pipe()
	origins := make(chan string, 2)
	go func() { readOrigins(t.Context(), input, origins) }()
	io.WriteString(output, "INF |  https://blue-one.trycloudflare.com  |\nINF Initial protocol http2\n")
	select {
	case <-origins:
		t.Fatal("address reported before the tunnel was registered")
	case <-time.After(50 * time.Millisecond):
	}
	io.WriteString(output, "INF Registered tunnel connection connIndex=0\n")
	select {
	case origin := <-origins:
		if origin != "https://blue-one.trycloudflare.com" {
			t.Fatal(origin)
		}
	case <-time.After(time.Second):
		t.Fatal("registered address missed")
	}
	output.Close()
}

func TestTunnelRetriesBeforeAddress(t *testing.T) {
	for _, recovers := range []bool{true, false} {
		m := testManager(database(t))
		m.retryInterval = time.Millisecond
		m.probe = func(context.Context, string, string) bool { return true }
		var attempts atomic.Int32
		m.connect = func(ctx context.Context, _, _ string, origins chan<- string) error {
			if attempts.Add(1) < connectAttempts || !recovers {
				return errors.New("address request timed out")
			}
			select {
			case origins <- "https://retry.trycloudflare.com":
			case <-ctx.Done():
			}
			<-ctx.Done()
			return ctx.Err()
		}
		m.start()
		want := "failed"
		if recovers {
			want = "ready"
		}
		until := time.Now().Add(2 * time.Second)
		for {
			s, err := m.command(t.Context(), "status", "")
			if err != nil {
				t.Fatal(err)
			}
			if s.State == want {
				break
			}
			if time.Now().After(until) {
				t.Fatal(s.State)
			}
			time.Sleep(5 * time.Millisecond)
		}
		m.Close()
		if attempts.Load() != connectAttempts {
			t.Fatal("unexpected attempts", attempts.Load())
		}
	}
}

func TestAddressLimitIsNotRetried(t *testing.T) {
	if !readOrigins(t.Context(), strings.NewReader("quick tunnel provisioning failed with status 429\n"), nil) {
		t.Fatal("limit missed")
	}
	m := testManager(database(t))
	defer m.Close()
	m.retryInterval = time.Millisecond
	var attempts atomic.Int32
	m.connect = func(context.Context, string, string, chan<- string) error {
		attempts.Add(1)
		return errLimited
	}
	m.start()
	until := time.Now().Add(time.Second)
	for {
		s, err := m.command(t.Context(), "status", "")
		if err != nil {
			t.Fatal(err)
		}
		if s.State == "failed" {
			if s.Failure != "limited" || attempts.Load() != 1 {
				t.Fatal(s.Failure, attempts.Load())
			}
			return
		}
		if time.Now().After(until) {
			t.Fatal(s.State)
		}
		time.Sleep(5 * time.Millisecond)
	}
}
