package api

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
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
	t.Setenv("PATH", t.TempDir())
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

	gl := fetchGitLabAvatarIcon(context.Background(), client, t.TempDir(), "gitlab.example.test", "team/app", true)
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

	a.enrichProjectIcons([]model.Project{p1, p2}, false)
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

func TestGitHubIconRefresh(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	run(t, dir, "remote", "add", "origin", "git@github.com:acme/widgets.git")
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	p := workspaces.Project(dir, "git", time.Now().UTC())
	p.Icon = &model.ProjectIcon{Type: "image", Source: "github", Label: "acme/widgets", Src: "old"}
	if err := h.db.AddProject(p); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	a := &API{Harness: h, iconClient: &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != "https://github.com/acme.png?size=64" {
			t.Errorf("unexpected URL: %s", r.URL)
		}
		if calls.Add(1) == 2 {
			return &http.Response{StatusCode: http.StatusServiceUnavailable, Body: http.NoBody}, nil
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(tinyPNGBytes))}, nil
	})}}
	ctx := t.Context()
	owner, err := a.projectIconRoute(ctx, "project/icon-source", Request{ID: p.ID})
	if err != nil || owner != (projectIconSource{Provider: "GitHub", Label: "acme"}) || calls.Load() != 0 {
		t.Fatalf("owner: %v, %v", owner, err)
	}

	a.enrichProjectIcons([]model.Project{p}, false)
	want := encodeProjectIconBytes(tinyPNGBytes, "github", "acme/widgets")
	current := func() model.Project {
		t.Helper()
		got, err := h.db.Project(p.ID)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	deadline := time.Now().Add(3 * time.Second)
	for !sameProjectIcon(current().Icon, want) && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	cached := current()
	if !sameProjectIcon(cached.Icon, want) {
		t.Fatalf("cached avatar was not refreshed: %+v", cached.Icon)
	}
	a.enrichProjectIcons([]model.Project{cached}, false)
	if _, err := a.projectIconRoute(ctx, "project/refresh-icon", Request{ID: p.ID, Provider: "GitHub"}); err == nil || !sameProjectIcon(current().Icon, want) {
		t.Fatal("a failed refresh must preserve the cached avatar")
	}

	manual := encodeProjectIconBytes(tinyPNGBytes, "", "")
	patch, err := json.Marshal(map[string]any{"icon": manual})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.workspaceRoute("project/update", Request{ID: p.ID, Patch: patch}); err != nil {
		t.Fatal(err)
	}
	if !sameProjectIcon(current().Icon, manual) {
		t.Fatalf("manual icon retained GitHub fields: %+v", current().Icon)
	}
	a.iconAttempts.Delete(p.ID)
	a.enrichProjectIcons([]model.Project{current()}, false)
	if _, scheduled := a.iconAttempts.Load(p.ID); scheduled {
		t.Fatal("manual icon scheduled for automatic refresh")
	}
	if _, err := a.saveProjectIcon(cached, p.Icon); err == nil || !sameProjectIcon(current().Icon, manual) {
		t.Fatal("late refresh replaced the manual icon")
	}
	if _, err := a.projectIconRoute(ctx, "project/refresh-icon", Request{ID: p.ID, Provider: "GitHub"}); err != nil || !sameProjectIcon(current().Icon, want) {
		t.Fatalf("manual switch back to GitHub failed: %v", err)
	}

	run(t, dir, "remote", "remove", "origin")
	if owner, err := a.projectIconRoute(ctx, "project/icon-source", Request{ID: p.ID}); err != nil || owner != (projectIconSource{}) {
		t.Fatalf("unexpected source without origin: %v, %v", owner, err)
	}
	if _, err := a.projectIconRoute(ctx, "project/refresh-icon", Request{ID: p.ID, Provider: "GitHub"}); err == nil || calls.Load() != 3 {
		t.Fatalf("unexpected GitHub fetch after remote change: %v, calls=%d", err, calls.Load())
	}
}

func TestGitLabProjectIconRefresh(t *testing.T) {
	oldStore, oldClient := tracker.DefaultSecretStore, integrationHTTPClient
	tracker.DefaultSecretStore = &memorySecretStore{}
	t.Cleanup(func() { tracker.DefaultSecretStore = oldStore; integrationHTTPClient = oldClient })
	ctx := t.Context()
	account := tracker.HostedAccount{Provider: "GitLab", ID: "test", Host: "code.example.test", Token: "test-token"}
	raw, err := json.Marshal(hostedAccounts{Accounts: []tracker.HostedAccount{account}})
	if err != nil {
		t.Fatal(err)
	}
	if err := tracker.DefaultSecretStore.Save(ctx, hostedService, "Soviff", string(raw)); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	integrationHTTPClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != account.Host || r.Header.Get("PRIVATE-TOKEN") != account.Token {
			t.Errorf("wrong account for %s", r.URL)
		}
		switch r.URL.EscapedPath() {
		case "/api/v4/projects/team%2Fsub%2Fapp/avatar":
			if calls.Add(1) == 2 {
				return &http.Response{StatusCode: http.StatusNotFound, Body: http.NoBody}, nil
			}
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(tinyPNGBytes))}, nil
		case "/api/v4/projects/team%2Fsub%2Fapp":
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"avatar_url":null,"namespace":{"avatar_url":"/group.png"}}`))}, nil
		default:
			t.Errorf("wrong project URL: %s", r.URL)
			return &http.Response{StatusCode: http.StatusNotFound, Body: http.NoBody}, nil
		}
	})}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, iconClient: &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		t.Errorf("unexpected fallback to %s", r.URL)
		return &http.Response{StatusCode: http.StatusNotFound, Body: http.NoBody}, nil
	})}}
	dir := repo(t)
	run(t, dir, "remote", "add", "origin", "git@code.example.test:team/sub/app.git")
	write(t, dir, "favicon.png", string(tinyPNGBytes))
	var add Request
	add.Path = dir
	saveSpaces(t, a, model.Space{ID: "work", Name: "Work", Accounts: map[string]string{"GitLab": account.ID}})
	add.SpaceID = "work"
	added, err := a.workspaceRoute("project/add", add)
	if err != nil {
		t.Fatal(err)
	}
	p := added.(model.Project)
	req := Request{ID: p.ID, Provider: "GitLab"}
	source, err := a.projectIconRoute(ctx, "project/icon-source", req)
	if err != nil || source != (projectIconSource{Provider: "GitLab", Label: "team/sub/app"}) {
		t.Fatalf("unexpected source: %+v, %v", source, err)
	}
	want := encodeProjectIconBytes(tinyPNGBytes, "gitlab", "team/sub/app")
	waitForAvatar := func() {
		t.Helper()
		deadline := time.Now().Add(3 * time.Second)
		for time.Now().Before(deadline) {
			got, err := h.db.Project(p.ID)
			if err == nil && sameProjectIcon(got.Icon, want) {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatal("GitLab avatar was not saved")
	}
	waitForAvatar()
	if _, err := a.projectIconRoute(ctx, "project/refresh-icon", req); err == nil {
		t.Fatal("expected unavailable avatar")
	}
	waitForAvatar()
	stale, err := h.db.UpdateProject(p.ID, func(p *model.Project) error {
		p.Icon.Src = "old"
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	a.iconAttempts.Delete(p.ID)
	a.enrichProjectIcons([]model.Project{stale}, false)
	waitForAvatar()
	if _, err := a.workspaceRoute("project/update", Request{ID: p.ID, Patch: []byte(`{"icon":{"type":"emoji","emoji":"🍊"}}`)}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.projectIconRoute(ctx, "project/refresh-icon", req); err != nil {
		t.Fatal(err)
	}
	waitForAvatar()
	run(t, dir, "remote", "set-url", "origin", "https://gitlab.example.test/team/sub/app.git")
	if _, err := a.projectIconRoute(ctx, "project/refresh-icon", req); err == nil || calls.Load() != 4 {
		t.Fatalf("unexpected request after host change: %v, calls=%d", err, calls.Load())
	}
}
