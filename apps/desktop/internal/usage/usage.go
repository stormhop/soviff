package usage

import (
	"encoding/json"
	"math"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Window struct {
	Label      string  `json:"label,omitempty"`
	Group      string  `json:"group,omitempty"`
	WindowName string  `json:"windowName,omitempty"`
	Used       float64 `json:"usedPercent"`
	Minutes    int     `json:"windowDurationMins"`
	Reset      int64   `json:"resetsAt"`
}
type Credits struct {
	Unit      string   `json:"unit"`
	Currency  string   `json:"currency,omitempty"`
	Unlimited bool     `json:"unlimited,omitempty"`
	Balance   *float64 `json:"balance,omitempty"`
	Spent     *float64 `json:"spent,omitempty"`
	Limit     *float64 `json:"limit,omitempty"`
}

type Report struct {
	Windows []Window
	Plan    string
	Credits *Credits
}

type Cache struct {
	mu      sync.Mutex
	entries map[string]cachedUsage
}

type cachedUsage struct {
	windows        []Window
	plan           string
	credits        *Credits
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
	return c.PutReport(key, Report{Windows: windows})
}

func (c *Cache) PutReport(key string, report Report) bool {
	return c.put(key, report, nil, false, false)
}

func (c *Cache) Billing(key string) (string, *Credits) {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry := c.entries[key]
	return entry.plan, entry.credits
}

func (c *Cache) RequireSignIn(key string) bool {
	return c.put(key, Report{}, nil, false, true)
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

func (c *Cache) put(key string, report Report, credits *CodexResetCredits, replaceCredits, signInRequired bool) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.putLocked(key, report, credits, replaceCredits, signInRequired)
}

func (c *Cache) putLocked(key string, report Report, credits *CodexResetCredits, replaceCredits, signInRequired bool) bool {
	if c.entries == nil {
		c.entries = map[string]cachedUsage{}
	}
	entry := c.entries[key]
	changed := !slices.Equal(entry.windows, report.Windows) || entry.plan != report.Plan || !reflect.DeepEqual(entry.credits, report.Credits) || entry.signInRequired != signInRequired
	if replaceCredits {
		previous := entry.resetCredits
		changed = changed || (previous == nil) != (credits == nil) ||
			previous != nil && credits != nil &&
				(previous.AvailableCount != credits.AvailableCount || previous.NextExpiresAt != credits.NextExpiresAt ||
					previous.BackendAccount != credits.BackendAccount || (previous.Credits == nil) != (credits.Credits == nil) ||
					!slices.Equal(previous.Credits, credits.Credits))
		entry.resetCredits = credits
	}
	entry.windows, entry.plan, entry.credits = slices.Clone(report.Windows), report.Plan, report.Credits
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

type codexWindow struct {
	Used    *float64 `json:"usedPercent"`
	Minutes int      `json:"windowDurationMins"`
	Reset   int64    `json:"resetsAt"`
}

type codexLimits struct {
	LimitID         string       `json:"limitId"`
	Primary         *codexWindow `json:"primary"`
	Secondary       *codexWindow `json:"secondary"`
	PlanType        string       `json:"planType"`
	IndividualLimit *struct {
		Remaining *float64 `json:"remainingPercent"`
		Reset     int64    `json:"resetsAt"`
		Used      string   `json:"used"`
		Limit     string   `json:"limit"`
	} `json:"individualLimit"`
	Credits *struct {
		HasCredits bool    `json:"hasCredits"`
		Unlimited  bool    `json:"unlimited"`
		Balance    *string `json:"balance"`
	} `json:"credits"`
}

func readCodexLimits(raw json.RawMessage) (codexLimits, bool) {
	var p struct {
		RateLimits codexLimits `json:"rateLimits"`
	}
	return p.RateLimits, json.Unmarshal(raw, &p) == nil
}

func (l codexLimits) windows() []Window {
	var windows []Window
	for i, w := range []*codexWindow{l.Primary, l.Secondary} {
		if w == nil || w.Used == nil {
			continue
		}
		minutes := w.Minutes
		for _, known := range []int{300, 10080} {
			if minutes >= known-1 && minutes <= known+1 {
				minutes = known
			}
		}
		if minutes <= 0 {
			minutes = []int{300, 10080}[i]
		}
		windows = append(windows, Window{Used: clampPercent(*w.Used), Minutes: minutes, Reset: w.Reset})
	}
	return windows
}

func (l codexLimits) monthly() []Window {
	if l.IndividualLimit == nil || l.IndividualLimit.Remaining == nil {
		return nil
	}
	return []Window{{Label: "Monthly", Used: clampPercent(100 - *l.IndividualLimit.Remaining), Minutes: monthlyMinutes, Reset: l.IndividualLimit.Reset}}
}

func (l codexLimits) credits() *Credits {
	if l.Credits == nil || !l.Credits.HasCredits && !l.Credits.Unlimited {
		return nil
	}
	credits := &Credits{Unit: "credits", Unlimited: l.Credits.Unlimited}
	if l.Credits.Balance != nil && !credits.Unlimited {
		balance, err := strconv.ParseFloat(strings.TrimSpace(*l.Credits.Balance), 64)
		if err == nil && !math.IsNaN(balance) && !math.IsInf(balance, 0) {
			balance = max(0, balance)
			credits.Balance = &balance
		}
	}
	if !credits.Unlimited && credits.Balance == nil {
		return nil
	}
	return credits
}

func ParseCodex(raw json.RawMessage) Report {
	limits, ok := readCodexLimits(raw)
	if !ok {
		return Report{}
	}
	windows := limits.windows()
	if len(windows) == 0 {
		windows = limits.monthly()
	}
	return Report{Windows: windows, Plan: limits.PlanType, Credits: limits.credits()}
}

func (c *Cache) MergeCodex(key string, raw json.RawMessage) bool {
	limits, ok := readCodexLimits(raw)
	if !ok || limits.LimitID != "" && limits.LimitID != "codex" {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	entry := c.entries[key]
	report := Report{Windows: slices.Clone(entry.windows), Plan: entry.plan, Credits: entry.credits}
	if limits.PlanType != "" && limits.PlanType != "unknown" {
		report.Plan = limits.PlanType
	}
	if limits.Credits != nil {
		report.Credits = limits.credits()
	}
	updates := limits.windows()
	isMonthlyCap := func(w Window) bool { return w.Label == "Monthly" }
	if len(updates) > 0 {
		report.Windows = slices.DeleteFunc(report.Windows, isMonthlyCap)
	} else if !slices.ContainsFunc(report.Windows, func(w Window) bool { return !isMonthlyCap(w) }) {
		updates = limits.monthly()
	}
	for _, update := range updates {
		i := slices.IndexFunc(report.Windows, func(w Window) bool { return w.Minutes == update.Minutes })
		if i < 0 {
			report.Windows = append(report.Windows, update)
		} else {
			report.Windows[i] = update
		}
	}
	slices.SortStableFunc(report.Windows, func(a, b Window) int { return a.Minutes - b.Minutes })
	return c.putLocked(key, report, nil, false, false)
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
	i := slices.IndexFunc(windows, func(w Window) bool { return w.Minutes == window.Minutes && w.Label == window.Label })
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
