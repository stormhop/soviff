package api

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

type usageReport struct {
	store.UsageStats
	PricesUpdating bool                   `json:"pricesUpdating"`
	Account        string                 `json:"account,omitempty"`
	Windows        []usage.Window         `json:"windows,omitempty"`
	History        []store.ObservedWindow `json:"history,omitempty"`
}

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
	stats, err := h.db.UsageStats(ctx, r.Days, idFilter, time.Now(), h.rates.Find)
	if err != nil {
		return nil, err
	}
	report := usageReport{UsageStats: stats}
	if slices.ContainsFunc(stats.Buckets, func(b store.UsageBucket) bool { return b.Unpriced > 0 && b.Model != "" }) {
		report.PricesUpdating = h.rates.Refresh(h.ctx)
	}
	if r.Provider == "" {
		return report, nil
	}
	c, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	id := c.Active[r.Provider]
	report.Account = "System profile"
	for _, entry := range c.Accounts {
		if entry.Provider == r.Provider && entry.ID == id {
			report.Account = entry.Name
			break
		}
	}
	key := r.Provider + ":" + id
	report.Windows = h.limits.Get(key)
	report.History, err = h.db.UsageWindows(ctx, key, stats.Start)
	return report, err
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
