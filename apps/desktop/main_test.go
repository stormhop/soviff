package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/api"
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
	if providers.Code != http.StatusOK || !strings.Contains(providers.Body.String(), `"Codex CLI"`) {
		t.Fatalf("providers response = %d %q", providers.Code, providers.Body.String())
	}

	models := httptest.NewRecorder()
	request = httptest.NewRequest(http.MethodPost, "/api/agent/models", strings.NewReader(`{"agent":{"providers":[{"id":"fixture","name":"Codex CLI","kind":"codex","binary":"/nonexistent-hunklo-fixture"}]}}`))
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
