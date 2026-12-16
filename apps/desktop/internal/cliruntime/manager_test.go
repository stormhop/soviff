package cliruntime

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/sha512"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestManagedRuntimePublishesOnlyVerifiedReleases(t *testing.T) {
	if runtime.GOOS == "windows" || !Supported("claude") {
		t.Skip("fixture uses a POSIX executable")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	waiting := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		version := strings.TrimPrefix(req.URL.Path, "/")
		if version == "3.0.0" {
			w.WriteHeader(http.StatusOK)
			w.(http.Flusher).Flush()
			close(waiting)
			<-req.Context().Done()
			return
		}
		_, _ = fmt.Fprint(w, fixtureCLI(version))
	}))
	defer server.Close()

	manager := New(ctx, t.TempDir(), nil)
	version := "1.0.0"
	badChecksum := false
	manager.lookup = func(context.Context, string) (release, error) {
		digest := fmt.Sprintf("%x", sha256.Sum256([]byte(fixtureCLI(version))))
		if badChecksum {
			digest = strings.Repeat("0", 64)
		}
		return release{version: version, url: server.URL + "/" + version, digest: digest}, nil
	}

	run := func(mode InstallMode) {
		t.Helper()
		if err := manager.Start("claude", mode); err != nil {
			t.Fatal(err)
		}
		manager.Wait()
	}
	run(Automatic)
	if binary, _ := manager.Installed("claude"); binary != "" {
		t.Fatal("Automatic check performed a first install")
	}
	run(Install)
	old, installed := manager.Installed("claude")
	if installed != version {
		t.Fatalf("First install: %+v", manager.Status("claude"))
	}

	run(Update)
	if current, _ := manager.Installed("claude"); current != old {
		t.Fatal("Checking an up-to-date runtime reinstalled it")
	}

	version, badChecksum = "2.0.0", true
	run(Automatic)
	if got := manager.Status("claude"); got.Version != "1.0.0" || got.Phase != "failed" {
		t.Fatalf("Invalid update displaced the verified binary: %+v", got)
	}
	badChecksum = false
	run(Install)
	if got := manager.Status("claude"); got.Version != version || got.Phase != "" {
		t.Fatalf("Manual retry did not publish the update: %+v", got)
	}
	if _, err := os.Stat(old); err != nil {
		t.Fatalf("Update removed the executable used by existing sessions: %v", err)
	}

	version = "3.0.0"
	if err := manager.Start("claude", Install); err != nil {
		t.Fatal(err)
	}
	select {
	case <-waiting:
	case <-time.After(5 * time.Second):
		cancel()
		t.Fatal("Download did not start")
	}
	manager.Cancel("claude", manager.Status("claude").Operation)
	manager.Wait()
	if got := manager.Status("claude"); got.Version != "2.0.0" || got.Phase != "cancelled" {
		t.Fatalf("Cancelled download displaced the verified runtime: %+v", got)
	}
}

func fixtureCLI(version string) string {
	return fmt.Sprintf("#!/bin/sh\nprintf '%%s (Claude Code)\\n' '%s'\n", version)
}

func TestManagedAgyInstallsAndUpdatesVendorArchive(t *testing.T) {
	if runtime.GOOS == "windows" || !Supported("agy") {
		t.Skip("fixture uses a POSIX executable")
	}
	archives := make(map[string][]byte)
	for _, version := range []string{"1.0.0", "1.1.0"} {
		var data bytes.Buffer
		gzipWriter := gzip.NewWriter(&data)
		tarWriter := tar.NewWriter(gzipWriter)
		binary := []byte(fmt.Sprintf("#!/bin/sh\nprintf '%%s\\n' '%s'\n", version))
		if err := tarWriter.WriteHeader(&tar.Header{Name: "antigravity", Mode: 0755, Size: int64(len(binary))}); err != nil {
			t.Fatal(err)
		}
		if _, err := tarWriter.Write(binary); err != nil {
			t.Fatal(err)
		}
		if err := tarWriter.Close(); err != nil {
			t.Fatal(err)
		}
		if err := gzipWriter.Close(); err != nil {
			t.Fatal(err)
		}
		archives[version] = data.Bytes()
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		_, _ = w.Write(archives[strings.TrimPrefix(req.URL.Path, "/")])
	}))
	defer server.Close()
	manager := New(context.Background(), t.TempDir(), nil)
	version := "1.0.0"
	manager.lookup = func(context.Context, string) (release, error) {
		return release{
			version: version, url: server.URL + "/" + version, archive: true, sha512: true,
			digest: fmt.Sprintf("%x", sha512.Sum512(archives[version])),
		}, nil
	}
	for _, mode := range []InstallMode{Install, Automatic} {
		if err := manager.Start("agy", mode); err != nil {
			t.Fatal(err)
		}
		manager.Wait()
		binary, installed := manager.Installed("agy")
		if installed != version || filepath.Base(binary) != "agy" {
			t.Fatalf("Unexpected Antigravity runtime: %+v", manager.Status("agy"))
		}
		version = "1.1.0"
	}
}

func TestWindowsManagedRuntimeCatalog(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows runtime paths require Windows")
	}
	for _, kind := range []string{"codex", "claude"} {
		if !Supported(kind) {
			t.Fatalf("%s runtime is unsupported for %s/%s", kind, runtime.GOOS, runtime.GOARCH)
		}
		if got := filepath.Base(binaryIn(filepath.Join("generation", "runtime"), kind)); got != kind+".exe" {
			t.Fatalf("%s runtime binary = %q", kind, got)
		}
	}
	if !Supported("agy") {
		t.Fatal("Antigravity runtime should be available on a supported Windows architecture")
	}
	if got := filepath.Base(binaryIn(filepath.Join("generation", "runtime"), "agy")); got != "agy.exe" {
		t.Fatalf("Antigravity runtime binary = %q", got)
	}
}

func TestWindowsManagedRuntimeInstallUpdateAndRemove(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows runtime layout requires Windows")
	}
	for _, kind := range []string{"codex", "claude", "agy"} {
		t.Run(kind, func(t *testing.T) {
			version := "1.0.0"
			payload := []byte("verified windows runtime")
			if kind == "codex" {
				payload = windowsCodexPackage(t)
			}
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = w.Write(payload)
			}))
			defer server.Close()
			manager := New(context.Background(), t.TempDir(), nil)
			manager.lookup = func(context.Context, string) (release, error) {
				if kind == "codex" {
					digest := fmt.Sprintf("%x", sha256.Sum256(payload))
					return release{version: version, url: server.URL, digest: digest, size: int64(len(payload)), archive: true}, nil
				}
				digest := fmt.Sprintf("%x", sha256.Sum256(payload))
				return release{version: version, url: server.URL, digest: digest, size: int64(len(payload))}, nil
			}
			manager.probe = func(_ context.Context, agent, binary, gotVersion, profile string) error {
				if agent != kind || gotVersion != version || profile == "" {
					return fmt.Errorf("invalid probe %s %s %s", agent, gotVersion, profile)
				}
				if _, err := os.Stat(binary); err != nil {
					return err
				}
				return nil
			}
			if err := manager.Start(kind, Install); err != nil {
				t.Fatal(err)
			}
			manager.Wait()
			binary, installed := manager.Installed(kind)
			if installed != version || filepath.Ext(binary) != ".exe" {
				t.Fatalf("installed = %q %q", binary, installed)
			}
			if pointer, err := os.ReadFile(filepath.Join(manager.root, kind, "current.txt")); err != nil || !strings.HasPrefix(string(pointer), version+"--") {
				t.Fatalf("current pointer = %q %v", pointer, err)
			}
			version = "1.1.0"
			if err := manager.Start(kind, Update); err != nil {
				t.Fatal(err)
			}
			manager.Wait()
			updated, actual := manager.Installed(kind)
			if actual != version || updated == binary {
				t.Fatal("failed to switch versions", actual)
			}
			if _, err := os.Stat(binary); err != nil {
				t.Fatal("retired executable removed too early", err)
			}
			if err := manager.Remove(kind); err != nil {
				t.Fatal(err)
			}
			if binary, version := manager.Installed(kind); binary != "" || version != "" {
				t.Fatalf("runtime survived remove = %q %q", binary, version)
			}
		})
	}
}

func windowsCodexPackage(t *testing.T) []byte {
	t.Helper()
	var data bytes.Buffer
	gzipWriter := gzip.NewWriter(&data)
	tarWriter := tar.NewWriter(gzipWriter)
	entries := []string{
		"bin/codex.exe",
		"bin/codex-exec-server.exe",
		"bin/codex-code-mode-host.exe",
		"codex-path/rg.exe",
		"codex-resources/codex-windows-sandbox-setup.exe",
	}
	for _, name := range entries {
		payload := []byte("fixture")
		if err := tarWriter.WriteHeader(&tar.Header{Name: name, Mode: 0755, Size: int64(len(payload))}); err != nil {
			t.Fatal(err)
		}
		if _, err := tarWriter.Write(payload); err != nil {
			t.Fatal(err)
		}
	}
	if err := tarWriter.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gzipWriter.Close(); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}

func TestManagedRuntimeRemovesInstalledVersion(t *testing.T) {
	if runtime.GOOS == "windows" || !Supported("claude") {
		t.Skip("fixture uses a POSIX executable")
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		_, _ = fmt.Fprint(w, fixtureCLI("1.0.0"))
	}))
	defer server.Close()

	var changes []bool
	manager := New(context.Background(), t.TempDir(), func(published bool) {
		changes = append(changes, published)
	})
	manager.lookup = func(context.Context, string) (release, error) {
		digest := fmt.Sprintf("%x", sha256.Sum256([]byte(fixtureCLI("1.0.0"))))
		return release{version: "1.0.0", url: server.URL + "/1.0.0", digest: digest}, nil
	}
	if err := manager.Start("claude", Install); err != nil {
		t.Fatal(err)
	}
	manager.Wait()
	if _, v := manager.Installed("claude"); v != "1.0.0" {
		t.Fatalf("expected installed 1.0.0, got %q", v)
	}

	changes = nil
	if err := manager.Remove("claude"); err != nil {
		t.Fatal(err)
	}
	if binary, v := manager.Installed("claude"); binary != "" || v != "" {
		t.Fatalf("runtime still installed after Remove: %q %q", binary, v)
	}
	if st := manager.Status("claude"); st.Version != "" || st.Phase != "" {
		t.Fatalf("unexpected status after Remove: %+v", st)
	}
	if len(changes) != 1 || !changes[0] {
		t.Fatalf("expected changed(true) callback on Remove, got %v", changes)
	}
	if err := manager.Remove("claude"); err != nil {
		t.Fatalf("second Remove should be idempotent: %v", err)
	}
}

func TestPruneOldGenerationsKeepsCurrentAndRecent(t *testing.T) {
	if runtime.GOOS == "windows" || !Supported("claude") {
		t.Skip("fixture uses POSIX executables and symlinks")
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		_, _ = fmt.Fprint(w, fixtureCLI(strings.TrimPrefix(req.URL.Path, "/")))
	}))
	defer server.Close()

	stateDir := t.TempDir()
	manager := New(context.Background(), stateDir, nil)
	version := "1.0.0"
	manager.lookup = func(context.Context, string) (release, error) {
		return release{
			version: version,
			url:     server.URL + "/" + version,
			digest:  fmt.Sprintf("%x", sha256.Sum256([]byte(fixtureCLI(version)))),
		}, nil
	}

	if err := manager.Start("claude", Install); err != nil {
		t.Fatal(err)
	}
	manager.Wait()
	gen1Bin, _ := manager.Installed("claude")
	gen1Dir := filepath.Dir(gen1Bin)

	// Age gen1 beyond 24h while it is still current, then publish gen2.
	// gen1 must remain alive right after publish (its mtime is refreshed on retirement).
	oldTime := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(gen1Dir, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}
	version = "2.0.0"
	if err := manager.Start("claude", Automatic); err != nil {
		t.Fatal(err)
	}
	manager.Wait()
	gen2Bin, installed := manager.Installed("claude")
	if installed != "2.0.0" {
		t.Fatalf("expected 2.0.0 installed, got %q", installed)
	}
	if _, err := os.Stat(gen1Dir); err != nil {
		t.Fatalf("recently retired generation was deleted too early: %v", err)
	}

	// Next check while gen1 is still < 24h retired must keep gen1.
	if err := manager.Start("claude", Automatic); err != nil {
		t.Fatal(err)
	}
	manager.Wait()
	if _, err := os.Stat(gen1Dir); err != nil {
		t.Fatalf("generation retired <24h ago was pruned: %v", err)
	}

	// Once gen1 is > 24h past retirement (and even if current gen2 is also > 24h old),
	// the next check prunes gen1 while preserving current gen2.
	gen2Dir := filepath.Dir(gen2Bin)
	if err := os.Chtimes(gen1Dir, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(gen2Dir, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}
	if err := manager.Start("claude", Automatic); err != nil {
		t.Fatal(err)
	}
	manager.Wait()
	if _, err := os.Stat(gen1Dir); !os.IsNotExist(err) {
		t.Fatalf("stale retired generation should have been pruned, err=%v", err)
	}
	if _, err := os.Stat(gen2Dir); err != nil {
		t.Fatalf("current generation should never be pruned: %v", err)
	}
}
