package usage

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/text/unicode/norm"
	"io"
	"math"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const (
	claudeSessionMinutes = 300
	claudeWeeklyMinutes  = 10080
	monthlyMinutes       = 43200
)

var claudeMaxTierPattern = regexp.MustCompile(`(?i)(?:^|_)max_(\d+x)$`)

type claudeOAuthCredentials struct {
	ClaudeAiOauth struct {
		AccessToken      string `json:"accessToken"`
		SubscriptionType string `json:"subscriptionType"`
		RateLimitTier    string `json:"rateLimitTier"`
	} `json:"claudeAiOauth"`
}

type claudeOAuthWindow struct {
	Utilization    *float64        `json:"utilization"`
	UsedPercentage *float64        `json:"used_percentage"`
	ResetsAt       json.RawMessage `json:"resets_at"`
}

type claudeOAuthLimit struct {
	Kind     string          `json:"kind"`
	Percent  *float64        `json:"percent"`
	ResetsAt json.RawMessage `json:"resets_at"`
	Scope    *struct {
		Model *struct {
			DisplayName string `json:"display_name"`
		} `json:"model"`
	} `json:"scope"`
}

type claudeOAuthSpend struct {
	Enabled bool            `json:"enabled"`
	Used    json.RawMessage `json:"used"`
	Limit   json.RawMessage `json:"limit"`
	Cap     *struct {
		Money json.RawMessage `json:"money"`
	} `json:"cap"`
	Balance json.RawMessage `json:"balance"`
	Percent *float64        `json:"percent"`
}

type claudeOAuthExtraUsage struct {
	Enabled       bool     `json:"is_enabled"`
	Currency      string   `json:"currency"`
	MonthlyLimit  *float64 `json:"monthly_limit"`
	UsedCredits   *float64 `json:"used_credits"`
	DecimalPlaces *float64 `json:"decimal_places"`
	Utilization   *float64 `json:"utilization"`
}

type claudeOAuthResponse struct {
	FiveHour      *claudeOAuthWindow     `json:"five_hour"`
	SevenDay      *claudeOAuthWindow     `json:"seven_day"`
	Limits        []claudeOAuthLimit     `json:"limits"`
	FableWeekly   *claudeOAuthWindow     `json:"fable_weekly"`
	FableSevenDay *claudeOAuthWindow     `json:"fable_seven_day"`
	SevenDayFable *claudeOAuthWindow     `json:"seven_day_fable"`
	Spend         *claudeOAuthSpend      `json:"spend"`
	ExtraUsage    *claudeOAuthExtraUsage `json:"extra_usage"`
}

var (
	claudeOAuthTimeout   = 10 * time.Second
	ErrClaudeCredentials = errors.New("No Claude usage credentials")
	ErrClaudeRateLimited = errors.New("Claude usage is rate limited right now.")
)

func ClaudeOAuth(ctx context.Context, dir string) (Report, error) {
	ctx, cancel := context.WithTimeout(ctx, claudeOAuthTimeout)
	defer cancel()
	token, plan, err := readClaudeOAuthToken(ctx, dir)
	if err != nil {
		return Report{}, err
	}
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.anthropic.com/api/oauth/usage", nil)
	if err != nil {
		return Report{}, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("User-Agent", "claude-code/2.1.0")
	req.Header.Set("anthropic-beta", "oauth-2025-04-20")
	client := http.Client{Timeout: claudeOAuthTimeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return Report{}, err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return Report{}, err
	}
	if res.StatusCode != 200 {
		return Report{}, claudeOAuthHTTPError(res.StatusCode, body)
	}
	return ParseClaudeOAuth(body, plan)
}

func readClaudeOAuthToken(ctx context.Context, dir string) (string, string, error) {
	customDir := dir != ""
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", "", err
		}
		dir = filepath.Join(home, ".claude")
	}
	if runtime.GOOS == "darwin" {
		services := []string{claudeKeychainService(dir)}
		if !customDir {
			services = append(services, "Claude Code-credentials")
		}
		for _, service := range services {
			data, err := exec.CommandContext(ctx, "/usr/bin/security", "find-generic-password", "-s", service, "-w").Output()
			if err == nil {
				if token, plan, ok := parseClaudeCredentials(data); ok {
					return token, plan, nil
				}
			}
		}
	}
	if data, err := os.ReadFile(filepath.Join(dir, ".credentials.json")); err == nil {
		if token, plan, ok := parseClaudeCredentials(data); ok {
			return token, plan, nil
		}
	}
	return "", "", ErrClaudeCredentials
}

func claudeKeychainService(dir string) string {
	hash := sha256.Sum256([]byte(norm.NFC.String(dir)))
	return fmt.Sprintf("Claude Code-credentials-%x", hash[:4])
}

func parseClaudeCredentials(data []byte) (string, string, bool) {
	var auth claudeOAuthCredentials
	if json.Unmarshal(data, &auth) != nil || auth.ClaudeAiOauth.AccessToken == "" {
		return "", "", false
	}
	return auth.ClaudeAiOauth.AccessToken, formatClaudePlan(auth.ClaudeAiOauth.SubscriptionType, auth.ClaudeAiOauth.RateLimitTier), true
}

func formatClaudePlan(subscriptionType, rateLimitTier string) string {
	sub := strings.TrimSpace(subscriptionType)
	if sub == "" {
		return ""
	}
	if strings.EqualFold(sub, "max") {
		if m := claudeMaxTierPattern.FindStringSubmatch(strings.TrimSpace(rateLimitTier)); len(m) == 2 {
			return "max_" + strings.ToLower(m[1])
		}
	}
	return sub
}

func claudeOAuthHTTPError(status int, body []byte) error {
	if status == http.StatusTooManyRequests {
		return ErrClaudeRateLimited
	}
	var payload struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(body, &payload) == nil {
		if msg := strings.TrimSpace(payload.Error.Message); msg != "" {
			return errors.New(msg)
		}
	}
	return fmt.Errorf("Claude usage: HTTP %d", status)
}

func ParseClaudeOAuth(raw []byte, plan string) (Report, error) {
	var resp claudeOAuthResponse
	if err := json.Unmarshal(raw, &resp); err != nil {
		return Report{}, err
	}
	session := parseClaudeOAuthWindow(resp.FiveHour, claudeSessionMinutes, "")
	weekly := parseClaudeOAuthWindow(resp.SevenDay, claudeWeeklyMinutes, "")
	fable := parseClaudeFableWeekly(resp)
	var monthly *Window
	if session == nil && weekly == nil {
		monthly = parseClaudeMonthly(resp)
	}
	out := Report{Plan: plan, Credits: parseClaudeCredits(resp, session == nil && weekly == nil && strings.EqualFold(plan, "enterprise"))}
	for _, w := range []*Window{session, weekly, fable, monthly} {
		if w != nil {
			out.Windows = append(out.Windows, *w)
		}
	}
	return out, nil
}

func parseClaudeCredits(resp claudeOAuthResponse, uncapped bool) *Credits {
	if spend := resp.Spend; spend != nil {
		limit := parseClaudeAmount(spend.Limit)
		if limit == nil && spend.Cap != nil {
			limit = parseClaudeAmount(spend.Cap.Money)
		}
		spent, balance := parseClaudeAmount(spend.Used), parseClaudeAmount(spend.Balance)
		if spend.Enabled && (balance != nil || spent != nil && *spent >= 0 && (limit != nil || uncapped)) {
			credits := &Credits{Unit: "currency", Currency: claudeCurrency(spend), Balance: balance}
			if limit != nil || uncapped {
				credits.Spent, credits.Limit = spent, limit
			}
			return credits
		}
	}
	if extra := resp.ExtraUsage; extra != nil && extra.Enabled {
		limit, spent := scaleClaudeMinor(extra.MonthlyLimit, extra.DecimalPlaces), scaleClaudeMinor(extra.UsedCredits, extra.DecimalPlaces)
		if limit != nil && spent != nil {
			currency := strings.TrimSpace(extra.Currency)
			if currency == "" {
				currency = "USD"
			}
			return &Credits{Unit: "currency", Currency: currency, Spent: spent, Limit: limit}
		}
	}
	return nil
}

func claudeCurrency(spend *claudeOAuthSpend) string {
	amounts := []json.RawMessage{spend.Used, spend.Limit, spend.Balance}
	if spend.Cap != nil {
		amounts = append(amounts, spend.Cap.Money)
	}
	for _, raw := range amounts {
		var money struct {
			Currency string `json:"currency"`
		}
		if json.Unmarshal(raw, &money) == nil && money.Currency != "" {
			return money.Currency
		}
	}
	return "USD"
}

func parseClaudeOAuthWindow(w *claudeOAuthWindow, minutes int, label string) *Window {
	if w == nil {
		return nil
	}
	used := w.Utilization
	if used == nil {
		used = w.UsedPercentage
	}
	if used == nil || math.IsNaN(*used) || math.IsInf(*used, 0) {
		return nil
	}
	return &Window{
		Label:   label,
		Used:    clampPercent(*used),
		Minutes: minutes,
		Reset:   parseClaudeResetUnix(w.ResetsAt),
	}
}

func parseClaudeFableWeekly(resp claudeOAuthResponse) *Window {
	for _, lim := range resp.Limits {
		if lim.Kind != "weekly_scoped" || lim.Percent == nil || math.IsNaN(*lim.Percent) || math.IsInf(*lim.Percent, 0) {
			continue
		}
		if lim.Scope == nil || lim.Scope.Model == nil {
			continue
		}
		if !strings.EqualFold(strings.TrimSpace(lim.Scope.Model.DisplayName), "fable") {
			continue
		}
		return parseClaudeOAuthWindow(&claudeOAuthWindow{
			UsedPercentage: lim.Percent,
			ResetsAt:       lim.ResetsAt,
		}, claudeWeeklyMinutes, "Fable")
	}
	for _, candidate := range []*claudeOAuthWindow{resp.FableWeekly, resp.FableSevenDay, resp.SevenDayFable} {
		if w := parseClaudeOAuthWindow(candidate, claudeWeeklyMinutes, "Fable"); w != nil {
			return w
		}
	}
	return nil
}

func parseClaudeMonthly(resp claudeOAuthResponse) *Window {
	if w := parseClaudeSpendMonthly(resp.Spend); w != nil {
		return w
	}
	return parseClaudeExtraUsageMonthly(resp.ExtraUsage)
}

func parseClaudeSpendMonthly(spend *claudeOAuthSpend) *Window {
	if spend == nil {
		return nil
	}
	used := parseClaudeAmount(spend.Used)
	limit := parseClaudeAmount(spend.Limit)
	if limit == nil && spend.Cap != nil {
		limit = parseClaudeAmount(spend.Cap.Money)
	}
	balance := parseClaudeAmount(spend.Balance)
	if limit == nil && balance == nil {
		return nil
	}
	var pct *float64
	if spend.Percent != nil && !math.IsNaN(*spend.Percent) && !math.IsInf(*spend.Percent, 0) {
		v := clampPercent(*spend.Percent)
		pct = &v
	} else if limit != nil && *limit > 0 && used != nil {
		v := clampPercent(*used / *limit * 100)
		pct = &v
	}
	if pct == nil || limit == nil || *limit <= 0 {
		return nil
	}
	return &Window{
		Label:   "Monthly",
		Used:    *pct,
		Minutes: monthlyMinutes,
	}
}

func parseClaudeExtraUsageMonthly(extra *claudeOAuthExtraUsage) *Window {
	if extra == nil {
		return nil
	}
	limit := scaleClaudeMinor(extra.MonthlyLimit, extra.DecimalPlaces)
	if limit == nil {
		return nil
	}
	used := scaleClaudeMinor(extra.UsedCredits, extra.DecimalPlaces)
	var pct *float64
	if *limit > 0 && used != nil {
		v := clampPercent(*used / *limit * 100)
		pct = &v
	} else if extra.Utilization != nil && !math.IsNaN(*extra.Utilization) && !math.IsInf(*extra.Utilization, 0) {
		v := clampPercent(*extra.Utilization)
		pct = &v
	}
	if pct == nil || *limit <= 0 {
		return nil
	}
	return &Window{
		Label:   "Monthly",
		Used:    *pct,
		Minutes: monthlyMinutes,
	}
}

func parseClaudeAmount(raw json.RawMessage) *float64 {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return nil
	}
	var num float64
	if json.Unmarshal(trimmed, &num) == nil && !math.IsNaN(num) && !math.IsInf(num, 0) {
		return &num
	}
	var money struct {
		AmountMinor *float64 `json:"amount_minor"`
		Exponent    *float64 `json:"exponent"`
	}
	if json.Unmarshal(trimmed, &money) == nil {
		return scaleClaudeMinor(money.AmountMinor, money.Exponent)
	}
	return nil
}

func scaleClaudeMinor(amountMinor, exponent *float64) *float64 {
	if amountMinor == nil || math.IsNaN(*amountMinor) || math.IsInf(*amountMinor, 0) {
		return nil
	}
	exp := 2.0
	if exponent != nil {
		exp = *exponent
	}
	if math.IsNaN(exp) || math.IsInf(exp, 0) || math.Trunc(exp) != exp || exp < 0 || exp > 6 {
		return nil
	}
	v := *amountMinor / math.Pow10(int(exp))
	return &v
}

func parseClaudeResetUnix(raw json.RawMessage) int64 {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return 0
	}
	var num float64
	if json.Unmarshal(trimmed, &num) == nil && !math.IsNaN(num) && !math.IsInf(num, 0) {
		return normalizeUnixSeconds(num)
	}
	var s string
	if json.Unmarshal(trimmed, &s) != nil {
		return 0
	}
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	if num, err := strconv.ParseFloat(s, 64); err == nil && !math.IsNaN(num) && !math.IsInf(num, 0) {
		return normalizeUnixSeconds(num)
	}
	if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
		return t.Unix()
	}
	return 0
}

func normalizeUnixSeconds(v float64) int64 {
	if v > 1e10 {
		return int64(v / 1000)
	}
	return int64(v)
}

func clampPercent(v float64) float64 {
	return math.Min(100, math.Max(0, v))
}
