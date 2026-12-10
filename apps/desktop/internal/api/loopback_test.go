package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestLoopbackOnlyRejectsForeignHosts(t *testing.T) {
	t.Parallel()
	handler := LoopbackOnly(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	for host, want := range map[string]int{
		"127.0.0.1:7421":         http.StatusNoContent,
		"localhost:7421":         http.StatusNoContent,
		"LOCALHOST.":             http.StatusNoContent,
		"[::1]:7421":             http.StatusNoContent,
		"[::1]":                  http.StatusNoContent,
		"wails.localhost":        http.StatusNoContent,
		"127.0.0.2":              http.StatusNoContent,
		"evil.example:7421":      http.StatusForbidden,
		"localhost.evil.example": http.StatusForbidden,
		"192.168.1.10:7421":      http.StatusForbidden,
		"":                       http.StatusForbidden,
	} {
		r := httptest.NewRequest("POST", "/api/terminal/create", nil)
		r.Host = host
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != want {
			t.Errorf("%q: got %d, want %d", host, w.Code, want)
		}
	}
}
