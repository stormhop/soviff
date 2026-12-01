package orchestrator

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

type ErrorClassification struct {
	Code      string
	Transient bool
	ResetAt   string
}

var (
	reISO8601   = regexp.MustCompile(`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})`)
	reRetrySecs = regexp.MustCompile(`(?i)(?:retry[- ]after|try again in|reset(?:s)? in)\s*[:=]?\s*(\d+)\s*(s|sec|secs|seconds|m|min|mins|minutes|h|hr|hrs|hours)?`)
)

func ClassifyError(err error, now time.Time) ErrorClassification {
	if err == nil {
		return ErrorClassification{}
	}
	msg := err.Error()
	lower := strings.ToLower(msg)

	isQuota := strings.Contains(lower, "usage_limit") ||
		strings.Contains(lower, "usage limit") ||
		strings.Contains(lower, "rate limit") ||
		strings.Contains(lower, "rate_limit") ||
		strings.Contains(lower, "too many requests") ||
		strings.Contains(lower, "429") ||
		strings.Contains(lower, "quota exceeded") ||
		strings.Contains(lower, "insufficient_quota") ||
		strings.Contains(lower, "credit balance")
	if isQuota {
		return ErrorClassification{
			Code:      "usage_limit",
			Transient: false,
			ResetAt:   extractResetAt(msg, now),
		}
	}

	isTransient := strings.Contains(lower, "502") ||
		strings.Contains(lower, "503") ||
		strings.Contains(lower, "504") ||
		strings.Contains(lower, "529") ||
		strings.Contains(lower, "overloaded") ||
		strings.Contains(lower, "bad gateway") ||
		strings.Contains(lower, "service unavailable") ||
		strings.Contains(lower, "gateway timeout") ||
		strings.Contains(lower, "connection reset") ||
		strings.Contains(lower, "broken pipe") ||
		strings.Contains(lower, "unexpected eof") ||
		strings.Contains(lower, "temporary failure") ||
		strings.Contains(lower, "temporarily unavailable") ||
		strings.Contains(lower, "i/o timeout") ||
		strings.Contains(lower, "tls handshake timeout")
	if isTransient {
		return ErrorClassification{
			Code:      "transient",
			Transient: true,
		}
	}

	return ErrorClassification{
		Code:      "provider_error",
		Transient: false,
	}
}

func extractResetAt(msg string, now time.Time) string {
	if m := reISO8601.FindString(msg); m != "" {
		return m
	}
	if sub := reRetrySecs.FindStringSubmatch(msg); len(sub) >= 2 {
		val, err := strconv.Atoi(sub[1])
		if err == nil && val > 0 {
			unit := strings.ToLower(strings.TrimSpace(sub[2]))
			d := time.Duration(val) * time.Second
			if strings.HasPrefix(unit, "m") {
				d = time.Duration(val) * time.Minute
			} else if strings.HasPrefix(unit, "h") {
				d = time.Duration(val) * time.Hour
			}
			if !now.IsZero() {
				return now.UTC().Add(d).Format(time.RFC3339)
			}
		}
	}
	return ""
}
