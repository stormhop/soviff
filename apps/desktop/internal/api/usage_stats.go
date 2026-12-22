package api

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

func (a *API) usageStats(ctx context.Context, r Request) (any, error) {
	h := a.Harness
	if h == nil || h.db == nil {
		return nil, errors.New("Usage store unavailable")
	}
	idFilter := r.Provider
	switch r.Provider {
	case "", "codex", "claude":
	case "antigravity":
		if p, ok := h.antigravityProvider(); ok {
			idFilter = p.ID
		}
	default:
		return nil, errors.New("Invalid usage provider")
	}
	stats, err := h.db.UsageStats(ctx, r.Days, idFilter, time.Now())
	if err != nil {
		return nil, err
	}
	if r.Provider == "" {
		return stats, nil
	}
	c, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	id := c.Active[r.Provider]
	account := "System profile"
	for _, entry := range c.Accounts {
		if entry.Provider == r.Provider && entry.ID == id {
			account = entry.Name
			break
		}
	}
	key := r.Provider + ":" + id
	history, err := h.db.UsageWindows(ctx, key, stats.Start)
	if err != nil {
		return nil, err
	}
	return struct {
		store.UsageStats
		Account string                 `json:"account"`
		Windows []usage.Window         `json:"windows"`
		History []store.ObservedWindow `json:"history"`
	}{stats, account, h.limits.Get(key), history}, nil
}

func (a *API) saveUsageImage(content string) (string, error) {
	if a.Export == nil {
		return "download", nil
	}
	prefix := "data:image/png;base64,"
	if !strings.HasPrefix(content, prefix) {
		return "", errors.New("Expected a PNG usage card")
	}
	data, err := base64.StdEncoding.DecodeString(content[len(prefix):])
	if err != nil || !strings.HasPrefix(string(data), "\x89PNG\r\n\x1a\n") {
		return "", errors.New("Invalid usage card")
	}
	saved, err := a.Export("soviff-usage.png", bytes.NewReader(data))
	if !saved {
		return "cancelled", err
	}
	return "saved", err
}
