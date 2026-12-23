package orchestrator

import (
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const maxResetWait = 31 * 24 * time.Hour

var ErrAuthenticationRequired = errors.New("Authentication required")

type ErrorClassification struct {
	Code        string
	FailureKind string
	Window      string
	Transient   bool
	Retryable   bool
	ResetAt     string
}

var (
	reISO8601       = regexp.MustCompile(`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})`)
	reClaudeEpoch   = regexp.MustCompile(`(?i)claude ai usage limit reached\|(\d{9,11})`)
	reClaudeClock   = regexp.MustCompile(`(?i)\bresets (?:([A-Z][a-z]{2}) (\d{1,2}), (?:(\d{4}), )?)?(\d{1,2})(?::(\d{2}))? ?(am|pm)\b(?: \(([^)]+)\))?`)
	reTryAgainAt    = regexp.MustCompile(`(?i)\btry again at (?:([A-Z][a-z]{2})[a-z]* (\d{1,2})(?:st|nd|rd|th)?,? (?:(\d{4}),? )?)?(\d{1,2})(?::(\d{2}))? ?(am|pm)\b()`)
	reUTCClock      = regexp.MustCompile(`(?i)\bat (\d{1,2}):(\d{2})\s*UTC\b`)
	reRetryAfter    = regexp.MustCompile(`(?i)(?:retry[- ]after|try again in|reset(?:s)? in)\s*[:=]?\s*(\d.*)`)
	reDurationPart  = regexp.MustCompile(`(?i)^[\s,]*(?:and\s+)?(\d+(?:\.\d+)?)\s*(milliseconds?|msecs?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)?(?:[^a-z]|$|\d)`)
	reHTTP429       = regexp.MustCompile(`(?i)(?:http|status|code|error|response)\s*[:=]?\s*429\b|\b429\s+too many`)
	reHTTPTransient = regexp.MustCompile(`(?i)(?:http|status|code|error|response)\s*[:=]?\s*(?:408|500|502|503|504|529)\b|\b(?:408|500|502|503|504|529)\s+(?:request timeout|internal server error|bad gateway|service unavailable|gateway timeout|overloaded)`)
	reHTTPAuth      = regexp.MustCompile(`(?i)(?:http|status|code|error|response)\s*[:=]?\s*(?:401|403)\b`)
)

func ClassifyError(err error, now time.Time) ErrorClassification {
	if err == nil {
		return ErrorClassification{}
	}
	msg := err.Error()
	lower := strings.ToLower(msg)
	authRequired := errors.Is(err, ErrAuthenticationRequired)
	if now.IsZero() {
		now = time.Now().UTC()
	}

	isQuota := strings.Contains(lower, "usage_limit") ||
		strings.Contains(lower, "usage limit") ||
		strings.Contains(lower, "usagelimitexceeded") ||
		strings.Contains(lower, "rate limit") ||
		strings.Contains(lower, "rate_limit") ||
		strings.Contains(lower, "too many requests") ||
		reHTTP429.MatchString(msg) ||
		strings.Contains(lower, "quota exceeded") ||
		strings.Contains(lower, "quota reached") ||
		strings.Contains(lower, "limit reached") && strings.Contains(lower, "reset") ||
		strings.Contains(lower, "quota has been exhausted") ||
		strings.Contains(lower, "insufficient_quota") ||
		strings.Contains(lower, "credits_depleted") ||
		strings.Contains(lower, "credit balance") ||
		strings.Contains(lower, "hit your limit") ||
		strings.Contains(lower, "hit your ") && strings.Contains(lower, "limit")
	if isQuota && !authRequired {
		return ErrorClassification{
			Code:        "usage_limit",
			FailureKind: "usageLimitReached",
			Window:      detectLimitWindow(lower),
			Transient:   false,
			Retryable:   true,
			ResetAt:     extractResetAt(msg, now),
		}
	}

	isAuth := authRequired ||
		strings.Contains(lower, "authentication required") ||
		strings.Contains(lower, "sign in required") ||
		strings.Contains(lower, "not signed in") ||
		strings.Contains(lower, "not logged in") ||
		strings.Contains(lower, "please sign in") ||
		strings.Contains(lower, "sign in first") ||
		strings.Contains(lower, "authentication failed") ||
		strings.Contains(lower, "invalid api key") ||
		strings.Contains(lower, "invalid_api_key") ||
		strings.Contains(lower, "oauth token") && strings.Contains(lower, "expired") ||
		strings.Contains(lower, "unauthorized") ||
		reHTTPAuth.MatchString(msg)
	if isAuth {
		return ErrorClassification{
			Code:        "auth_required",
			FailureKind: "notSignedIn",
			Transient:   false,
			Retryable:   false,
		}
	}

	isContextFull := strings.Contains(lower, "context_length_exceeded") ||
		strings.Contains(lower, "context length exceeded") ||
		strings.Contains(lower, "maximum context length") ||
		strings.Contains(lower, "prompt is too long") ||
		strings.Contains(lower, "context window") && (strings.Contains(lower, "exceeded") || strings.Contains(lower, "full"))
	if isContextFull {
		return ErrorClassification{
			Code:        "context_full",
			FailureKind: "contextFull",
			Transient:   false,
			Retryable:   false,
		}
	}

	isMissingCLI := strings.Contains(lower, "is not installed") ||
		strings.Contains(lower, "executable not found") ||
		strings.Contains(lower, "executable file not found")
	if isMissingCLI {
		return ErrorClassification{
			Code:        "cli_missing",
			FailureKind: "cliMissing",
			Transient:   false,
			Retryable:   false,
		}
	}

	isModelUnavailable := strings.Contains(lower, "model not found") ||
		strings.Contains(lower, "model is not available") ||
		strings.Contains(lower, "model is not supported") ||
		strings.Contains(lower, "unsupported model") ||
		strings.Contains(lower, "does not exist or you do not have access")
	if isModelUnavailable {
		return ErrorClassification{
			Code:        "model_unavailable",
			FailureKind: "modelUnavailable",
			Transient:   false,
			Retryable:   false,
		}
	}

	isTransient := reHTTPTransient.MatchString(msg) ||
		strings.Contains(lower, "overloaded") ||
		strings.Contains(lower, "bad gateway") ||
		strings.Contains(lower, "service unavailable") ||
		strings.Contains(lower, "gateway timeout") ||
		strings.Contains(lower, "internal server error") ||
		strings.Contains(lower, "connection reset") ||
		strings.Contains(lower, "connection refused") ||
		strings.Contains(lower, "connection closed") ||
		strings.Contains(lower, "network is unreachable") ||
		strings.Contains(lower, "no such host") ||
		strings.Contains(lower, "broken pipe") ||
		strings.Contains(lower, "unexpected eof") ||
		strings.Contains(lower, "stream disconnected") ||
		strings.Contains(lower, "stream ended before") ||
		strings.Contains(lower, "stream stalled") ||
		strings.Contains(lower, "goaway") ||
		strings.Contains(lower, "temporary failure") ||
		strings.Contains(lower, "temporarily unavailable") ||
		strings.Contains(lower, "i/o timeout") ||
		strings.Contains(lower, "tls handshake timeout") ||
		strings.Contains(lower, "timeout awaiting response headers")
	if isTransient {
		return ErrorClassification{
			Code:        "transient",
			FailureKind: "providerUnavailable",
			Transient:   true,
			Retryable:   true,
		}
	}

	if strings.Contains(lower, "process exited") || strings.Contains(lower, "exited unexpectedly") {
		return ErrorClassification{
			Code:        "provider_exited",
			FailureKind: "providerExited",
			Transient:   false,
			Retryable:   true,
		}
	}

	return ErrorClassification{
		Code:        "provider_error",
		FailureKind: "providerResponseFailed",
		Transient:   false,
		Retryable:   true,
	}
}

func detectLimitWindow(lower string) string {
	switch {
	case strings.Contains(lower, "credits_depleted") || strings.Contains(lower, "credit balance") || strings.Contains(lower, "overage"):
		return "credits"
	case strings.Contains(lower, "seven_day_opus") || strings.Contains(lower, "seven_day_sonnet") || strings.Contains(lower, "opus limit") || strings.Contains(lower, "sonnet limit"):
		return "weeklyModel"
	case strings.Contains(lower, "seven_day") || strings.Contains(lower, "weekly"):
		return "weekly"
	case strings.Contains(lower, "five_hour") || strings.Contains(lower, "session"):
		return "session"
	default:
		return "session"
	}
}

func validateResetTime(at, now time.Time) string {
	if at.IsZero() {
		return ""
	}
	if !now.IsZero() && at.Sub(now) > maxResetWait {
		return ""
	}
	return at.UTC().Format(time.RFC3339)
}

func extractResetAt(msg string, now time.Time) string {
	if sub := reClaudeEpoch.FindStringSubmatch(msg); len(sub) == 2 {
		if sec, err := strconv.ParseInt(sub[1], 10, 64); err == nil && sec > 0 {
			return validateResetTime(time.Unix(sec, 0).UTC(), now)
		}
	}
	if m := reISO8601.FindString(msg); m != "" {
		normalized := normalizeISO8601(m)
		if at, err := time.Parse(time.RFC3339Nano, normalized); err == nil {
			return validateResetTime(at, now)
		}
	}
	if sub := reClaudeClock.FindStringSubmatch(msg); len(sub) >= 7 {
		if at, ok := parseClockReset(sub, now); ok {
			return validateResetTime(at, now)
		}
	}
	if sub := reTryAgainAt.FindStringSubmatch(msg); len(sub) == 8 {
		if at, ok := parseClockReset(sub, now); ok {
			return validateResetTime(at, now)
		}
	}
	if sub := reUTCClock.FindStringSubmatch(msg); len(sub) == 3 && !now.IsZero() {
		hour, err1 := strconv.Atoi(sub[1])
		minute, err2 := strconv.Atoi(sub[2])
		if err1 == nil && err2 == nil && hour >= 0 && hour < 24 && minute >= 0 && minute < 60 {
			base := now.UTC()
			cand := time.Date(base.Year(), base.Month(), base.Day(), hour, minute, 0, 0, time.UTC)
			if !cand.After(base) {
				cand = cand.Add(24 * time.Hour)
			}
			return validateResetTime(cand, now)
		}
	}
	if sub := reRetryAfter.FindStringSubmatch(msg); len(sub) == 2 && !now.IsZero() {
		if wait := parseWait(sub[1]); wait > 0 {
			return validateResetTime(now.UTC().Add(wait+time.Second-time.Nanosecond), now)
		}
	}
	return ""
}

func parseWait(text string) time.Duration {
	var total time.Duration
	for {
		part := reDurationPart.FindStringSubmatchIndex(text)
		if part == nil {
			return total
		}
		value, err := strconv.ParseFloat(text[part[2]:part[3]], 64)
		if err != nil || value > maxResetWait.Seconds()*1000 {
			return total
		}
		if part[4] < 0 {
			if total == 0 {
				total = time.Duration(value * float64(time.Second))
			}
			return total
		}
		total += time.Duration(value * float64(waitUnit(strings.ToLower(text[part[4]:part[5]]))))
		text = text[part[5]:]
	}
}

func waitUnit(name string) time.Duration {
	switch {
	case strings.HasPrefix(name, "ms") || strings.HasPrefix(name, "milli"):
		return time.Millisecond
	case strings.HasPrefix(name, "s"):
		return time.Second
	case strings.HasPrefix(name, "m"):
		return time.Minute
	case strings.HasPrefix(name, "h"):
		return time.Hour
	case strings.HasPrefix(name, "d"):
		return 24 * time.Hour
	default:
		return 7 * 24 * time.Hour
	}
}

func normalizeISO8601(raw string) string {
	n := len(raw)
	if n >= 5 && (raw[n-5] == '+' || raw[n-5] == '-') && raw[n-3] != ':' {
		return raw[:n-2] + ":" + raw[n-2:]
	}
	return raw
}

func parseClockReset(sub []string, now time.Time) (time.Time, bool) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	loc := time.Local
	if tz := strings.TrimSpace(sub[7]); tz != "" {
		if loaded, err := time.LoadLocation(tz); err == nil {
			loc = loaded
		}
	}
	ref := now.In(loc)
	hour, err := strconv.Atoi(sub[4])
	if err != nil || hour < 1 || hour > 12 {
		return time.Time{}, false
	}
	minute := 0
	if sub[5] != "" {
		minute, err = strconv.Atoi(sub[5])
		if err != nil || minute < 0 || minute > 59 {
			return time.Time{}, false
		}
	}
	meridiem := strings.ToLower(sub[6])
	if meridiem == "pm" && hour != 12 {
		hour += 12
	} else if meridiem == "am" && hour == 12 {
		hour = 0
	}
	year, month, day := ref.Year(), ref.Month(), ref.Day()
	hasDate := sub[1] != "" && sub[2] != ""
	if hasDate {
		parsedMonth, err := time.Parse("Jan", sub[1])
		if err != nil {
			return time.Time{}, false
		}
		month = parsedMonth.Month()
		day, err = strconv.Atoi(sub[2])
		if err != nil || day < 1 || day > 31 {
			return time.Time{}, false
		}
		if sub[3] != "" {
			if y, err := strconv.Atoi(sub[3]); err == nil && y >= 2000 {
				year = y
			}
		}
	}
	cand := time.Date(year, month, day, hour, minute, 0, 0, loc)
	if !hasDate && !cand.After(ref) {
		cand = cand.AddDate(0, 0, 1)
	} else if hasDate && sub[3] == "" && cand.Before(ref.Add(-12*time.Hour)) {
		cand = cand.AddDate(1, 0, 0)
	}
	return cand.UTC(), true
}
