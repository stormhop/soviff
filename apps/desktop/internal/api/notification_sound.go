package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
)

var soundID = regexp.MustCompile(`^[a-f0-9]{64}\.(mp3|wav|ogg|m4a|aac|flac)$`)

func systemSounds() []string {
	names := []string{}
	if runtime.GOOS != "darwin" {
		return names
	}
	entries, _ := os.ReadDir("/System/Library/Sounds")
	for _, entry := range entries {
		if !entry.IsDir() && filepath.Ext(entry.Name()) == ".aiff" {
			names = append(names, strings.TrimSuffix(entry.Name(), ".aiff"))
		}
	}
	return names
}

func (a *API) notificationSound(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	dir := filepath.Join(a.Store.Dir, "notification-sounds")
	id := r.URL.Query().Get("id")
	if r.Method == "GET" && strings.HasPrefix(id, "system:") && slices.Contains(systemSounds(), id[7:]) {
		http.ServeFile(w, r, filepath.Join("/System/Library/Sounds", id[7:]+".aiff"))
		return
	}
	if r.Method == "GET" && soundID.MatchString(id) {
		http.ServeFile(w, r, filepath.Join(dir, id))
		return
	}
	ext := strings.ToLower(filepath.Ext(r.URL.Query().Get("name")))
	if r.Method != "POST" || !soundID.MatchString(strings.Repeat("0", 64)+ext) {
		http.Error(w, "Unsupported notification sound", 400)
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 20<<20))
	if len(data) == 0 && err == nil {
		err = errors.New("Empty audio file")
	}
	hash := sha256.Sum256(data)
	id = hex.EncodeToString(hash[:]) + ext
	if err == nil {
		err = os.MkdirAll(dir, 0700)
	}
	if err == nil {
		err = os.WriteFile(filepath.Join(dir, id), data, 0600)
	}
	if err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	json.NewEncoder(w).Encode(id)
}
