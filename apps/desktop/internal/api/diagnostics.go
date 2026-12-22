package api

import (
	"context"
	"io"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"runtime/debug"
	"strings"
	"sync"
	"unicode/utf8"
)

const (
	appLogLimit        = 1 << 20
	diagnosticsLogTail = 64 << 10
	clientErrorLimit   = 8 << 10
	clientErrorCount   = 50
)

var secretPattern = regexp.MustCompile(`(?i)(://)[^/\s@]+@|\b(gh[pousr]_|github_pat_|glpat-|sk-|xox[a-z]-)[A-Za-z0-9_-]+|(bearer\s+)[^\s"']+`)

type Diagnostics struct {
	App          string            `json:"app"`
	Version      string            `json:"version"`
	Revision     string            `json:"revision,omitempty"`
	Platform     string            `json:"platform"`
	OSVersion    string            `json:"osVersion,omitempty"`
	Architecture string            `json:"architecture"`
	Runtime      string            `json:"runtime"`
	Agents       map[string]string `json:"agents"`
	Log          []string          `json:"log"`
}

func appLogPath(dir string) string {
	return filepath.Join(dir, "logs", "soviff.log")
}

func StartLog(dir string) (io.Closer, error) {
	path := appLogPath(dir)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	if info, err := os.Stat(path); err == nil && info.Size() > appLogLimit {
		if err := os.Rename(path, path+".1"); err != nil {
			return nil, err
		}
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, err
	}
	log.SetOutput(io.MultiWriter(file, os.Stderr))
	_ = debug.SetCrashOutput(file, debug.CrashOptions{})
	log.Printf("Soviff %s started on %s %s %s", AppVersion(), runtime.GOOS, osVersion(), runtime.GOARCH)
	return file, nil
}

func redact(text string) string {
	if home, err := os.UserHomeDir(); err == nil && len(home) > 1 {
		text = strings.ReplaceAll(text, home, "~")
	}
	return secretPattern.ReplaceAllString(text, "${1}${2}${3}[redacted]")
}

func logTail(path string, limit int64) []string {
	lines := []string{}
	file, err := os.Open(path)
	if err != nil {
		return lines
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return lines
	}
	offset := max(info.Size()-limit, 0)
	data, err := io.ReadAll(io.NewSectionReader(file, offset, limit))
	if err != nil {
		return lines
	}
	text := string(data)
	if offset > 0 {
		_, text, _ = strings.Cut(text, "\n")
	}
	if text = strings.TrimSpace(text); text == "" {
		return lines
	}
	return strings.Split(redact(text), "\n")
}

type clientErrors struct {
	mu    sync.Mutex
	last  string
	count int
}

func (c *clientErrors) record(text string) {
	text = strings.TrimSpace(text)
	if len(text) > clientErrorLimit {
		text = strings.ToValidUTF8(text[:clientErrorLimit], "")
	}
	if text == "" || !utf8.ValidString(text) {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if text == c.last || c.count >= clientErrorCount {
		return
	}
	c.last = text
	c.count++
	log.Printf("interface error: %s", redact(text))
}

func buildRevision() string {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return ""
	}
	for _, setting := range info.Settings {
		if setting.Key == "vcs.revision" {
			return setting.Value
		}
	}
	return ""
}

func (a *API) diagnostics(ctx context.Context) Diagnostics {
	result := Diagnostics{
		App:          "Soviff",
		Version:      AppVersion(),
		Revision:     buildRevision(),
		Platform:     runtime.GOOS,
		OSVersion:    osVersion(),
		Architecture: runtime.GOARCH,
		Runtime:      runtime.Version(),
		Agents:       a.Harness.installedAgentVersions(ctx),
		Log:          []string{},
	}
	if a.Store != nil {
		result.Log = logTail(appLogPath(a.Store.Dir), diagnosticsLogTail)
	}
	return result
}
