package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSystemDictationStartEndpoint(t *testing.T) {
	cases := []struct {
		name       string
		start      func() (bool, error)
		statusCode int
		started    bool
	}{
		{name: "starts", start: func() (bool, error) { return true, nil }, statusCode: http.StatusOK, started: true},
		{name: "unavailable responder", start: func() (bool, error) { return false, nil }, statusCode: http.StatusBadRequest},
		{name: "unsupported platform", statusCode: http.StatusBadRequest},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			server := &API{StartSystemDictation: test.start}
			request := httptest.NewRequest(http.MethodPost, "/api/system/dictation/start", strings.NewReader("{}"))
			request.Header.Set("Content-Type", "application/json")
			response := httptest.NewRecorder()
			server.ServeHTTP(response, request)
			if response.Code != test.statusCode {
				t.Fatalf("status = %d, want %d: %s", response.Code, test.statusCode, response.Body.String())
			}
			if test.statusCode != http.StatusOK {
				var body map[string]string
				if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || body["error"] == "" {
					t.Fatalf("expected an explicit unavailable error, got %q (%v)", response.Body.String(), err)
				}
				return
			}
			var body map[string]bool
			if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || body["started"] != test.started {
				t.Fatalf("response = %q (%v)", response.Body.String(), err)
			}
		})
	}
}
