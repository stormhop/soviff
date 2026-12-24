package api

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"runtime/debug"
)

func recoverRequest(w http.ResponseWriter, r *http.Request) {
	reason := recover()
	if reason == nil {
		return
	}
	if err, ok := reason.(error); ok && errors.Is(err, http.ErrAbortHandler) {
		return
	}
	log.Printf("panic in %s: %v\n%s", r.URL.Path, reason, debug.Stack())
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusInternalServerError)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": "Soviff ran into an internal error. Try again."})
}
