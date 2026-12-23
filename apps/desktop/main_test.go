package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/api"
	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestAppHandlerKeepsAPIAndFrontendDevServerRoutesSeparate(t *testing.T) {
	t.Setenv("FRONTEND_DEVSERVER_URL", "://invalid")

	store := &api.Store{Dir: t.TempDir()}
	harness := api.NewHarness(store)
	defer harness.Close()
	srv := &api.API{Store: store, Harness: harness}
	handler := appHandler(srv, assets)

	frontend := httptest.NewRecorder()
	handler.ServeHTTP(frontend, httptest.NewRequest(http.MethodGet, "/", nil))
	if frontend.Code != http.StatusInternalServerError {
		t.Fatalf("frontend response = %d %q", frontend.Code, frontend.Body.String())
	}

	providers := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/agent/providers", strings.NewReader(`{"agent":{}}`))
	request.Header.Set("Content-Type", "application/json")
	handler.ServeHTTP(providers, request)
	if providers.Code != http.StatusOK || !strings.Contains(providers.Body.String(), `"Codex"`) {
		t.Fatalf("providers response = %d %q", providers.Code, providers.Body.String())
	}

	models := httptest.NewRecorder()
	body, err := json.Marshal(map[string]any{"agent": map[string]any{"providers": []map[string]string{{"id": "fixture", "name": "Codex", "kind": "codex", "binary": filepath.Join(t.TempDir(), "missing")}}}})
	if err != nil {
		t.Fatal(err)
	}
	request = httptest.NewRequest(http.MethodPost, "/api/agent/models", bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	handler.ServeHTTP(models, request)
	if models.Code != http.StatusOK || !strings.Contains(models.Body.String(), `"ok":false`) || !strings.Contains(models.Body.String(), "not found") {
		t.Fatalf("models response = %d %q", models.Code, models.Body.String())
	}
}

func TestBundledAssetServerIncludesWailsRuntime(t *testing.T) {
	handler := application.BundledAssetFileServer(assets)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/wails/runtime.js", nil))
	if response.Code != http.StatusOK || !strings.Contains(response.Header().Get("Content-Type"), "javascript") {
		t.Fatalf("runtime response = %d %q", response.Code, response.Header().Get("Content-Type"))
	}
}
