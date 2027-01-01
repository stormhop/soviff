package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/api"
	"github.com/stormhop/soviff/apps/desktop/internal/remote"
)

type previewRemote struct{ *api.API }

func (p previewRemote) RemoteTasks(ctx context.Context, project, service string) ([]remote.Task, error) {
	if os.Getenv("SOVIFF_SMOKE_SERVICES") != "1" {
		return p.API.RemoteTasks(ctx, project, service)
	}
	return []remote.Task{{ID: "#42", Kind: "Issue", Title: "Check mobile navigation", State: "Open"}}, nil
}

type pushRecorder struct{ http.RoundTripper }

func (p pushRecorder) RoundTrip(r *http.Request) (*http.Response, error) {
	if !strings.HasSuffix(r.URL.Host, ".push.apple.com") {
		return p.RoundTripper.RoundTrip(r)
	}
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, err
	}
	line, err := json.Marshal(map[string]string{"url": r.URL.String(), "body": base64.StdEncoding.EncodeToString(body)})
	if err != nil {
		return nil, err
	}
	file, err := os.OpenFile(os.Getenv("SOVIFF_SMOKE_PUSH"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	if _, err := file.Write(append(line, '\n')); err != nil {
		return nil, err
	}
	return &http.Response{StatusCode: http.StatusCreated, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
}

func startPairingFixture(srv *api.API, reader, speech fs.FS) func() {
	var site *httptest.Server
	if os.Getenv("SOVIFF_SMOKE_CLIENT") == "1" {
		mux := http.NewServeMux()
		mux.Handle("/", http.FileServer(http.FS(reader)))
		mux.Handle("/speech/", http.StripPrefix("/speech/", http.FileServer(http.FS(speech))))
		site = httptest.NewTLSServer(mux)
		slot, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			panic(err)
		}
		port := slot.Addr().(*net.TCPAddr).Port
		slot.Close()
		if err := os.Setenv("SOVIFF_REMOTE_PORT", strconv.Itoa(port)); err != nil {
			panic(err)
		}
		if err := os.Setenv("SOVIFF_REMOTE_CLIENT_ORIGIN", site.URL); err != nil {
			panic(err)
		}
	}
	ts := httptest.NewUnstartedServer(nil)
	if err := os.Setenv("SOVIFF_REMOTE_ORIGIN", "https://"+ts.Listener.Addr().String()); err != nil {
		panic(err)
	}
	r, err := remote.StartIfRequested([]string{"--remote"}, srv.Harness.DB(), reader)
	if err != nil {
		panic(err)
	}

	ts.Config.Handler = httputil.NewSingleHostReverseProxy(&url.URL{Scheme: "http", Host: r.Addr()})
	ts.StartTLS()
	manager := remote.NewManager(srv.Harness.DB(), r, pushRecorder{ts.Client().Transport}, reader, previewRemote{srv}, remote.Source{})
	srv.RemotePanel = manager.Desktop
	return func() {
		manager.Close()
		ts.Close()
		if site != nil {
			site.Close()
		}
	}
}
