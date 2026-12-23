package api

import (
	"encoding/json"
	"log"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime/debug"
	"strings"
	"testing"
)

func startTestLog(t *testing.T, dir string) {
	t.Helper()
	closer, err := StartLog(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		log.SetOutput(os.Stderr)
		_ = debug.SetCrashOutput(nil, debug.CrashOptions{})
		closer.Close()
	})
}

func TestDiagnosticsReportVersionAndRedactedLog(t *testing.T) {
	previous := appVersion
	appVersion = "1.2.3"
	t.Cleanup(func() { appVersion = previous })
	home, err := os.UserHomeDir()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	startTestLog(t, dir)
	a := &API{Store: &Store{Dir: dir}}
	call := func(route string, body map[string]string) *httptest.ResponseRecorder {
		data, _ := json.Marshal(body)
		request := httptest.NewRequest("POST", "/api/"+route, strings.NewReader(string(data)))
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		a.ServeHTTP(response, request)
		if response.Code != 200 {
			t.Fatalf("%s: %d %s", route, response.Code, response.Body)
		}
		return response
	}
	message := "Render failed in " + filepath.Join(home, "work") + " https://user:secret@example.com ghp_abcdef123"
	call("app/log-error", map[string]string{"text": message})
	call("app/log-error", map[string]string{"text": message})
	var got Diagnostics
	if err := json.Unmarshal(call("settings/diagnostics", nil).Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Version != "1.2.3" {
		t.Fatalf("version = %q", got.Version)
	}
	text := strings.Join(got.Log, "\n")
	if strings.Count(text, "Render failed") != 1 || !strings.Contains(text, "Soviff 1.2.3 started") {
		t.Fatalf("log = %s", text)
	}
	for _, private := range []string{home, "secret", "abcdef123"} {
		if strings.Contains(text, private) {
			t.Fatalf("log contains %q: %s", private, text)
		}
	}
}

func TestLogRotatesAndTailStartsAtWholeLine(t *testing.T) {
	dir := t.TempDir()
	path := appLogPath(dir)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(strings.Repeat("old line\n", appLogLimit/8)), 0o600); err != nil {
		t.Fatal(err)
	}
	startTestLog(t, dir)
	if _, err := os.Stat(path + ".1"); err != nil {
		t.Fatal(err)
	}
	if lines := logTail(path, 1024); len(lines) != 1 {
		t.Fatalf("lines = %v", lines)
	}
	if lines := logTail(path+".1", 20); len(lines) != 2 || lines[0] != "old line" {
		t.Fatalf("lines = %q", lines)
	}
}
