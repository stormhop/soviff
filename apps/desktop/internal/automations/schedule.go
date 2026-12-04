package automations

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/robfig/cron/v3"
)

var parser = cron.NewParser(cron.Minute | cron.Hour | cron.Dom | cron.Month | cron.Dow)
var cronError = errors.New("Enter a valid five-field cron before saving")
var recurrenceError = errors.New("Unsupported automation recurrence")
var dayCodes = map[string]string{"SU": "0", "MO": "1", "TU": "2", "WE": "3", "TH": "4", "FR": "5", "SA": "6"}
var cronField = regexp.MustCompile(`^[a-zA-Z0-9*/,-]+$`)

func (a Automation) next(after time.Time) (time.Time, error) {
	loc := time.Local
	if a.Timezone != "" {
		var err error
		loc, err = time.LoadLocation(a.Timezone)
		if err != nil {
			return time.Time{}, err
		}
	}
	expr, err := a.expression()
	if err != nil {
		return time.Time{}, err
	}
	spec, err := parseCron(expr)
	if err != nil {
		return time.Time{}, err
	}
	local := after.In(loc)
	fields := strings.Fields(expr)
	var next time.Time
	if !strings.Contains(fields[0], "*") && !strings.Contains(fields[1], "*") {
		next = nextWallTime(spec, local)
	} else {
		next = spec.Next(local)
	}
	if next.IsZero() {
		return next, errors.New("Schedule has no upcoming occurrence")
	}
	return next.UTC(), nil
}
func (a Automation) expression() (string, error) {
	at := a.Time
	if at == "" {
		at = "09:00"
	}
	clock, err := time.Parse("15:04", at)
	if err != nil {
		return "", err
	}
	hour, minute := strconv.Itoa(clock.Hour()), strconv.Itoa(clock.Minute())
	day := "*"
	switch trigger := strings.TrimSpace(a.Trigger); trigger {
	case "hourly":
		hour = "*"
	case "daily":
	case "weekdays":
		day = "1-5"
	case "weekly":
		if a.Weekday < 0 || a.Weekday > 6 {
			return "", recurrenceError
		}
		day = strconv.Itoa(a.Weekday)
	default:
		if strings.Contains(trigger, "=") {
			return recurrence(trigger)
		}
		return trigger, nil
	}
	return fmt.Sprintf("%s %s * * %s", minute, hour, day), nil
}
func recurrence(trigger string) (string, error) {
	rule := map[string]string{}
	for _, part := range strings.Split(strings.TrimPrefix(strings.ToUpper(trigger), "RRULE:"), ";") {
		k, v, ok := strings.Cut(part, "=")
		if !ok || v == "" || rule[k] != "" {
			return "", recurrenceError
		}
		rule[k] = v
	}
	freq := rule["FREQ"]
	if freq != "HOURLY" && freq != "DAILY" && freq != "WEEKLY" {
		return "", recurrenceError
	}
	hour, minute, day := "9", "0", "*"
	if freq == "HOURLY" {
		hour = "*"
	}
	for k, v := range rule {
		switch k {
		case "FREQ":
		case "BYDAY":
			if freq != "WEEKLY" {
				return "", recurrenceError
			}
			days := strings.Split(v, ",")
			for i, d := range days {
				n, ok := dayCodes[d]
				if !ok {
					return "", recurrenceError
				}
				days[i] = n
			}
			day = strings.Join(days, ",")
		case "BYHOUR", "BYMINUTE":
			n, err := strconv.Atoi(v)
			if err != nil || n < 0 || n > 59 {
				return "", recurrenceError
			}
			if k == "BYHOUR" {
				if n > 23 || freq == "HOURLY" {
					return "", recurrenceError
				}
				hour = strconv.Itoa(n)
			} else {
				minute = strconv.Itoa(n)
			}
		default:
			return "", recurrenceError
		}
	}
	if freq == "WEEKLY" && day == "*" {
		return "", recurrenceError
	}
	return fmt.Sprintf("%s %s * * %s", minute, hour, day), nil
}
func parseCron(expr string) (cron.Schedule, error) {
	fields := strings.Fields(expr)
	if len(fields) != 5 {
		return nil, cronError
	}
	sizes := [5]int{60, 24, 31, 12, 7}
	for i, field := range fields {
		if !cronField.MatchString(field) {
			return nil, cronError
		}
		for _, part := range strings.Split(field, ",") {
			if _, v, ok := strings.Cut(part, "/"); ok {
				n, err := strconv.Atoi(v)
				if err != nil || n < 1 || n > sizes[i] {
					return nil, cronError
				}
			}
		}
	}
	weekday := strings.ToUpper(fields[4])
	terms := strings.Split(weekday, ",")
	var days []string
	for _, term := range terms {
		base, step, stepped := strings.Cut(term, "/")
		stride := 1
		if stepped {
			stride, _ = strconv.Atoi(step)
		}
		first, last, ranged := strings.Cut(base, "-")
		if base == "*" {
			first, last = "0", "7"
		} else if !ranged {
			last = first
			if stepped {
				last = "7"
			}
		}
		parseDay := func(v string) (int, error) {
			for i := time.Sunday; i <= time.Saturday; i++ {
				if strings.ToUpper(i.String()[:3]) == v || strings.ToUpper(i.String()[:2]) == v {
					return int(i), nil
				}
			}
			return strconv.Atoi(v)
		}
		lo, e := parseDay(first)
		hi, f := parseDay(last)
		if e != nil || f != nil || lo < 0 || hi > 7 || hi < lo {
			return nil, cronError
		}
		for d := lo; d <= hi; d += stride {
			days = append(days, strconv.Itoa(d%7))
		}
	}
	fields[4] = strings.Join(days, ",")
	schedule, err := parser.Parse(strings.Join(fields, " "))
	if err != nil {
		return nil, cronError
	}
	spec := schedule.(*cron.SpecSchedule)
	const wildcard = uint64(1) << 63
	if strings.Contains(weekday, "*") {
		spec.Dow |= wildcard
	}
	if strings.Contains(fields[2], "*") {
		spec.Dom |= wildcard
	}
	return spec, nil
}

func nextWallTime(schedule cron.Schedule, after time.Time) time.Time {
	loc := after.Location()
	year, month, day := after.Date()
	midnight := time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
	cursor := midnight.Add(-time.Second)
	var best, date time.Time
	var beforeOffset, afterOffset int
	for {
		wall := schedule.Next(cursor)
		if wall.IsZero() {
			return best
		}
		wallDate := wall.Truncate(24 * time.Hour)
		if !date.Equal(wallDate) {
			if !best.IsZero() {
				return best
			}
			date = wallDate
			_, beforeOffset = date.Add(-24 * time.Hour).In(loc).Zone()
			_, afterOffset = date.Add(36 * time.Hour).In(loc).Zone()
		}
		first := wall.Add(-time.Duration(beforeOffset) * time.Second)
		second := wall.Add(-time.Duration(afterOffset) * time.Second)
		_, firstOffset := first.In(loc).Zone()
		_, secondOffset := second.In(loc).Zone()
		candidate := first
		if secondOffset == afterOffset && (firstOffset != beforeOffset || second.Before(first)) {
			candidate = second
		}
		if candidate.After(after) && (best.IsZero() || candidate.Before(best)) {
			best = candidate
		}
		if beforeOffset == afterOffset && !best.IsZero() {
			return best
		}
		cursor = wall
	}
}
