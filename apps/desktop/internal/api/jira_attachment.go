package api

import (
	"net/http"
	"net/url"
	"strings"
)

func serveJiraAttachment(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	siteID := strings.TrimSpace(query.Get("siteId"))
	key := strings.TrimSpace(query.Get("key"))
	id := strings.TrimSpace(query.Get("id"))
	if siteID == "" || siteID == "all" || key == "" || id == "" {
		http.NotFound(w, r)
		return
	}
	entries, err := jiraClientsForSite(r.Context(), siteID)
	if err != nil || len(entries) != 1 || entries[0].account.ID != siteID {
		http.NotFound(w, r)
		return
	}
	data, kind, filename, err := entries[0].client.AttachmentContent(r.Context(), key, id)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Content-Disposition", "inline; filename*=UTF-8''"+url.PathEscape(filename))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	_, _ = w.Write(data)
}
