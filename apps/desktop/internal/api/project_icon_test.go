package api

import (
	"bytes"
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

var tinyPNGBytes, _ = base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=")

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestDetectLocalProjectIcon(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if got := detectLocalProjectIcon(dir); got != nil {
		t.Fatalf("expected nil for empty dir, got %+v", got)
	}
	if err := os.MkdirAll(filepath.Join(dir, "public"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "public", "favicon.png"), tinyPNGBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	got := detectLocalProjectIcon(dir)
	if got == nil || got.Type != "image" || got.Source != "file" || got.Label != "public/favicon.png" || !strings.HasPrefix(got.Src, "data:image/png;base64,") {
		t.Fatalf("unexpected local icon: %+v", got)
	}

	htmlDir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(htmlDir, "static", "img"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(htmlDir, "static", "img", "brand.png"), tinyPNGBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(htmlDir, "index.html"), []byte(`<html><head><link rel="icon" href="/static/img/brand.png?v=1"></head></html>`), 0o644); err != nil {
		t.Fatal(err)
	}
	gotHTML := detectLocalProjectIcon(htmlDir)
	if gotHTML == nil || gotHTML.Source != "file" || gotHTML.Label != "static/img/brand.png" {
		t.Fatalf("unexpected HTML icon: %+v", gotHTML)
	}
}

func TestFetchGitHubAndGitLabAvatarIcons(t *testing.T) {
	t.Parallel()
	client := &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			switch r.URL.String() {
			case "https://github.com/acme.png?size=64":
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"image/png"}},
					Body:       io.NopCloser(bytes.NewReader(tinyPNGBytes)),
				}, nil
			case "https://gitlab.example.test/api/v4/projects/team%2Fapp":
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"application/json"}},
					Body:       io.NopCloser(strings.NewReader(`{"avatar_url":"","namespace":{"avatar_url":"/uploads/-/system/group/avatar/1/logo.png"}}`)),
				}, nil
			case "https://gitlab.example.test/uploads/-/system/group/avatar/1/logo.png":
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"image/png"}},
					Body:       io.NopCloser(bytes.NewReader(tinyPNGBytes)),
				}, nil
			default:
				return &http.Response{StatusCode: http.StatusNotFound, Body: io.NopCloser(strings.NewReader(""))}, nil
			}
		}),
	}

	gh := fetchGitHubAvatarIcon(context.Background(), client, "github.com", "acme/widgets")
	if gh == nil || gh.Source != "github" || gh.Label != "acme/widgets" || !strings.HasPrefix(gh.Src, "data:image/png;base64,") {
		t.Fatalf("unexpected GitHub avatar: %+v", gh)
	}

	gl := fetchGitLabAvatarIcon(context.Background(), client, t.TempDir(), "gitlab.example.test", "team/app")
	if gl == nil || gl.Source != "gitlab" || gl.Label != "team/app" || !strings.HasPrefix(gl.Src, "data:image/png;base64,") {
		t.Fatalf("unexpected GitLab avatar: %+v", gl)
	}
}

func TestEnrichProjectIconsPersistsAndPreservesManualIcon(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "icon.png"), tinyPNGBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	manualDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(manualDir, "icon.png"), tinyPNGBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h}

	p1 := workspaces.Project(dir, "folder", time.Now().UTC())
	p2 := workspaces.Project(manualDir, "folder", time.Now().UTC())
	p2.Icon = &model.ProjectIcon{Type: "emoji", Emoji: "🚀"}
	if err := h.db.AddProject(p1); err != nil {
		t.Fatal(err)
	}
	if err := h.db.AddProject(p2); err != nil {
		t.Fatal(err)
	}

	a.enrichProjectIcons([]model.Project{p1, p2})
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		got, err := h.db.Project(p1.ID)
		if err == nil && got.Icon != nil && got.Icon.Source == "file" {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	got1, err := h.db.Project(p1.ID)
	if err != nil || got1.Icon == nil || got1.Icon.Source != "file" {
		t.Fatalf("p1 icon not persisted: %+v, err=%v", got1.Icon, err)
	}
	got2, err := h.db.Project(p2.ID)
	if err != nil || got2.Icon == nil || got2.Icon.Emoji != "🚀" {
		t.Fatalf("p2 manual icon overwritten: %+v, err=%v", got2.Icon, err)
	}
}
