package store

import (
	"cmp"
	"slices"
	"time"
)

type IssueTime struct {
	SiteID  string `json:"siteId"`
	Key     string `json:"key"`
	Title   string `json:"title"`
	Date    string `json:"date"`
	Seconds int    `json:"seconds"`
}

type timeSpan struct{ from, to time.Time }

func (s *Store) IssueChatTime(from, to time.Time) ([]IssueTime, error) {
	type issueKey struct{ site, key string }
	spans := map[issueKey][]timeSpan{}
	titles := map[issueKey]string{}
	waits := map[string][]timeSpan{}
	since, until := formatTime(from.Add(-24*time.Hour)), formatTime(to)
	rows, err := s.db.Query(`SELECT a.turn_id,a.created_at,a.resolved_at FROM approvals a JOIN threads t ON t.id=a.thread_id
 WHERE json_extract(t.meta_json,'$.issue.key')!='' AND a.resolved_at!='' AND a.created_at>=? AND a.created_at<?`, since, until)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var turn, start, end string
		if err := rows.Scan(&turn, &start, &end); err != nil {
			rows.Close()
			return nil, err
		}
		waits[turn] = append(waits[turn], timeSpan{parseTime(start), parseTime(end)})
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	rows, err = s.db.Query(`SELECT r.id,r.started_at,r.ended_at,coalesce(json_extract(t.meta_json,'$.issue.siteId'),''),json_extract(t.meta_json,'$.issue.key'),coalesce(json_extract(t.meta_json,'$.issue.title'),'')
 FROM turns r JOIN threads t ON t.id=r.thread_id WHERE json_extract(t.meta_json,'$.issue.key')!='' AND r.ended_at!='' AND r.started_at>=? AND r.started_at<?`, since, until)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, start, end, title string
		var key issueKey
		if err := rows.Scan(&id, &start, &end, &key.site, &key.key, &title); err != nil {
			return nil, err
		}
		titles[key] = title
		at, stop := parseTime(start), parseTime(end)
		for _, wait := range mergeSpans(waits[id]) {
			if wait.from.After(at) && wait.from.Before(stop) {
				spans[key] = append(spans[key], timeSpan{at, wait.from})
			}
			if wait.to.After(at) {
				at = wait.to
			}
		}
		if at.Before(stop) {
			spans[key] = append(spans[key], timeSpan{at, stop})
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []IssueTime{}
	for day := from; day.Before(to); day = day.AddDate(0, 0, 1) {
		next := day.AddDate(0, 0, 1)
		for key, list := range spans {
			total := time.Duration(0)
			for _, span := range mergeSpans(list) {
				start, end := span.from, span.to
				if start.Before(day) {
					start = day
				}
				if end.After(next) {
					end = next
				}
				if end.After(start) {
					total += end.Sub(start)
				}
			}
			if seconds := int(total.Seconds()); seconds > 0 {
				out = append(out, IssueTime{SiteID: key.site, Key: key.key, Title: titles[key], Date: day.Format(time.DateOnly), Seconds: seconds})
			}
		}
	}
	slices.SortFunc(out, func(a, b IssueTime) int {
		return cmp.Or(cmp.Compare(a.Date, b.Date), cmp.Compare(b.Seconds, a.Seconds), cmp.Compare(a.Key, b.Key))
	})
	return out, nil
}

func mergeSpans(list []timeSpan) []timeSpan {
	list = slices.Clone(list)
	slices.SortFunc(list, func(a, b timeSpan) int { return a.from.Compare(b.from) })
	var out []timeSpan
	for _, span := range list {
		if n := len(out); n > 0 && !span.from.After(out[n-1].to) {
			if span.to.After(out[n-1].to) {
				out[n-1].to = span.to
			}
			continue
		}
		out = append(out, span)
	}
	return out
}
