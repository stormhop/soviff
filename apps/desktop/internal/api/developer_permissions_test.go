package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDeveloperPermissionsStatusAndValidation(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	defer h.Close()
	srv := &API{Store: st, Harness: h}

	req := httptest.NewRequest(http.MethodPost, "/api/settings/developer-permissions/status", bytes.NewReader([]byte("{}")))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
	}
	var items []DeveloperPermissionStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &items); err != nil {
		t.Fatal(err)
	}
	if len(items) != len(developerPermissionOrder) {
		t.Fatalf("got %d permissions, want %d", len(items), len(developerPermissionOrder))
	}
	for i, id := range developerPermissionOrder {
		if items[i].ID != id || items[i].Status == "" {
			t.Fatalf("item %d = %+v, want id=%s with status", i, items[i], id)
		}
	}

	badReq := httptest.NewRequest(http.MethodPost, "/api/settings/developer-permissions/request", bytes.NewReader([]byte(`{"id":"invalid"}`)))
	badReq.Header.Set("Content-Type", "application/json")
	badRec := httptest.NewRecorder()
	srv.ServeHTTP(badRec, badReq)
	if badRec.Code == http.StatusOK {
		t.Fatalf("expected error for invalid permission id, got 200: %s", badRec.Body.String())
	}
}
