package usage

import (
	"encoding/json"
	"slices"
	"sync"
	"time"
)

type Window struct {
	Plan       string  `json:"-"`
	Label      string  `json:"label,omitempty"`
	Group      string  `json:"group,omitempty"`
	WindowName string  `json:"windowName,omitempty"`
	Used       float64 `json:"usedPercent"`
	Minutes    int     `json:"windowDurationMins"`
	Reset      int64   `json:"resetsAt"`
}
type Cache struct {
	mu      sync.Mutex
	entries map[string]cachedUsage
}

type cachedUsage struct {
	windows        []Window
	updatedAt      int64
	resetCredits   *CodexResetCredits
	signInRequired bool
	nextPoll       time.Time
	retryDelay     time.Duration
	failure        Failure
}

type Failure struct {
	Message string `json:"message"`
	Code    string `json:"code,omitempty"`
}

func (c *Cache) Get(key string) []Window {
	windows, _, _, _ := c.Snapshot(key)
	return windows
}
func (c *Cache) Snapshot(key string) ([]Window, int64, *CodexResetCredits, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry := c.entries[key]
	return slices.Clone(entry.windows), entry.updatedAt, entry.resetCredits, entry.signInRequired
}
func (c *Cache) Put(key string, windows []Window) bool {
	return c.put(key, windows, nil, false, false)
}

func (c *Cache) RequireSignIn(key string) bool {
	return c.put(key, nil, nil, false, true)
}

func (c *Cache) PutCodex(key string, raw json.RawMessage, credits *CodexResetCredits) bool {
	return c.put(key, ParseCodex(raw), credits, true, false)
}

func (c *Cache) ClearCodexResetCredits(key string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if entry, ok := c.entries[key]; ok {
		entry.resetCredits = nil
		c.entries[key] = entry
	}
}

func (c *Cache) put(key string, windows []Window, credits *CodexResetCredits, replaceCredits, signInRequired bool) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = map[string]cachedUsage{}
	}
	entry := c.entries[key]
	changed := !slices.Equal(entry.windows, windows) || entry.signInRequired != signInRequired
	if replaceCredits {
		previous := entry.resetCredits
		changed = changed || (previous == nil) != (credits == nil) ||
			previous != nil && credits != nil &&
				(previous.AvailableCount != credits.AvailableCount || previous.NextExpiresAt != credits.NextExpiresAt ||
					previous.BackendAccount != credits.BackendAccount || (previous.Credits == nil) != (credits.Credits == nil) ||
					!slices.Equal(previous.Credits, credits.Credits))
		entry.resetCredits = credits
	}
	entry.windows = slices.Clone(windows)
	entry.updatedAt = time.Now().UnixMilli()
	entry.signInRequired = signInRequired
	c.entries[key] = entry
	return changed
}

type CodexResetCredit struct {
	ID        string `json:"id"`
	Status    string `json:"status"`
	Title     string `json:"title"`
	ExpiresAt int64  `json:"expiresAt"`
}

type CodexResetCredits struct {
	AvailableCount int                `json:"availableCount"`
	Credits        []CodexResetCredit `json:"credits"`
	NextExpiresAt  int64              `json:"nextExpiresAt,omitempty"`
	BackendAccount string             `json:"-"`
}

func ParseCodexResetCredits(raw json.RawMessage) *CodexResetCredits {
	var response struct {
		ResetCredits *struct {
			AvailableCount *int `json:"availableCount"`
			CodexResetCredits
		} `json:"rateLimitResetCredits"`
	}
	if json.Unmarshal(raw, &response) != nil || response.ResetCredits == nil || response.ResetCredits.AvailableCount == nil {
		return nil
	}
	credits := response.ResetCredits.CodexResetCredits
	credits.AvailableCount = max(0, *response.ResetCredits.AvailableCount)
	if credits.NextExpiresAt == 0 {
		for _, credit := range credits.Credits {
			if credit.Status == "available" && credit.ExpiresAt > 0 &&
				(credits.NextExpiresAt == 0 || credit.ExpiresAt < credits.NextExpiresAt) {
				credits.NextExpiresAt = credit.ExpiresAt
			}
		}
	}
	return &credits
}
func ParseCodex(raw json.RawMessage) []Window {
	var p struct {
		RateLimits struct {
			Primary, Secondary *Window
			PlanType           string
		}
	}
	if json.Unmarshal(raw, &p) != nil {
		return nil
	}
	var windows []Window
	for _, w := range []*Window{p.RateLimits.Primary, p.RateLimits.Secondary} {
		if w != nil && w.Used >= 0 && w.Used <= 100 {
			w.Plan = p.RateLimits.PlanType
			windows = append(windows, *w)
		}
	}
	return windows
}
func ParseClaude(raw json.RawMessage) []Window {
	var info struct {
		RateLimitType string
		Utilization   *float64
		ResetsAt      int64
		Status        string
	}
	if json.Unmarshal(raw, &info) != nil {
		return nil
	}
	minutes := map[string]int{"five_hour": 300, "seven_day": 10080}[info.RateLimitType]
	if minutes == 0 {
		return nil
	}
	used := 100.
	if info.Utilization != nil {
		if *info.Utilization < 0 || *info.Utilization > 1 {
			return nil
		}
		used = *info.Utilization * 100
	} else if info.Status != "rejected" {
		return nil
	}
	return []Window{{Used: used, Minutes: minutes, Reset: info.ResetsAt}}
}

func (c *Cache) MergeClaude(key string, window Window) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = map[string]cachedUsage{}
	}
	entry := c.entries[key]
	entry.updatedAt = time.Now().UnixMilli()
	windows := entry.windows
	i := slices.IndexFunc(windows, func(w Window) bool { return w.Minutes == window.Minutes })
	if i < 0 {
		windows = append(windows, window)
	} else {
		if windows[i] == window {
			c.entries[key] = entry
			return false
		}
		windows[i] = window
	}
	slices.SortFunc(windows, func(a, b Window) int { return a.Minutes - b.Minutes })
	entry.windows = windows
	c.entries[key] = entry
	return true
}
func (c *Cache) Reset(key string) int64 {
	var reset int64
	for _, w := range c.Get(key) {
		if w.Used >= 100 {
			reset = max(reset, w.Reset)
		}
	}
	return reset
}

func (c *Cache) Failure(key string) Failure {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.entries[key].failure
}

func (c *Cache) SetFailure(key string, failure Failure) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry := c.entries[key]
	if entry.failure == failure {
		return false
	}
	if c.entries == nil {
		c.entries = map[string]cachedUsage{}
	}
	entry.failure = failure
	c.entries[key] = entry
	return true
}

func (c *Cache) NextPoll(key string) time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.entries[key].nextPoll
}

func (c *Cache) SchedulePoll(key string, interval time.Duration, retry bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = map[string]cachedUsage{}
	}
	entry := c.entries[key]
	if retry {
		entry.retryDelay = min(interval, max(30*time.Second, 2*entry.retryDelay))
		interval = entry.retryDelay
	} else {
		entry.retryDelay = 0
	}
	entry.nextPoll = time.Now().UTC().Add(interval)
	c.entries[key] = entry
}
