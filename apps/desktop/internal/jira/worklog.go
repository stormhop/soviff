package jira

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

type Worklog struct {
	ID      string `json:"id"`
	Key     string `json:"key"`
	Title   string `json:"title"`
	Date    string `json:"date"`
	Started string `json:"started"`
	Seconds int    `json:"seconds"`
	Comment string `json:"comment,omitempty"`
}

type WorklogPeriod struct {
	Worklogs    []Worklog `json:"worklogs"`
	HoursPerDay float64   `json:"hoursPerDay"`
}

type WorklogChange struct {
	ID        string   `json:"id,omitempty"`
	FromKey   string   `json:"fromKey,omitempty"`
	Key       string   `json:"key"`
	Dates     []string `json:"dates"`
	Started   string   `json:"started,omitempty"`
	Seconds   int      `json:"seconds"`
	Comment   string   `json:"comment"`
	Remaining *int     `json:"remaining,omitempty"`
}

type WorklogResult struct {
	OK    bool     `json:"ok"`
	Saved []string `json:"saved"`
	Error string   `json:"error,omitempty"`
	Moved string   `json:"moved,omitempty"`
}

type worklogMove struct {
	key, id string
	body    string
}

var worklogMoves = struct {
	sync.Mutex
	pending map[string]worklogMove
	locks   map[string]*sync.Mutex
}{pending: map[string]worklogMove{}, locks: map[string]*sync.Mutex{}}

func (c Client) worklogKey(key, id string) string {
	return strings.Join([]string{c.browseBase(), c.Email, key, id}, "\x00")
}

func lockWorklog(key string) func() {
	worklogMoves.Lock()
	lock := worklogMoves.locks[key]
	if lock == nil {
		lock = &sync.Mutex{}
		worklogMoves.locks[key] = lock
	}
	worklogMoves.Unlock()
	lock.Lock()
	return lock.Unlock
}

func pendingWorklog(key string) (worklogMove, bool) {
	worklogMoves.Lock()
	defer worklogMoves.Unlock()
	move, ok := worklogMoves.pending[key]
	return move, ok
}

func rememberWorklog(key string, move *worklogMove) {
	worklogMoves.Lock()
	defer worklogMoves.Unlock()
	if move == nil {
		delete(worklogMoves.pending, key)
	} else {
		worklogMoves.pending[key] = *move
	}
}

func missingWorklog(err error) bool {
	var status *tracker.HTTPStatusError
	return errors.As(err, &status) && status.StatusCode == 404
}

type IssueRef struct {
	Key   string `json:"key"`
	Title string `json:"title"`
	Type  string `json:"type,omitempty"`
}

var worklogID = regexp.MustCompile(`^\d+$`)

func (c Client) Myself(ctx context.Context) (*User, []string, error) {
	var raw map[string]any
	if err := c.Request(ctx, "GET", c.apiPrefix()+"/myself", nil, &raw); err != nil {
		return nil, nil, err
	}
	user := mapUser(raw)
	if user == nil {
		return nil, nil, errors.New("Jira did not return an account identity.")
	}
	return user, userIDs(raw), nil
}

func userIDs(raw any) []string {
	m := asMap(raw)
	var ids []string
	for _, field := range []string{"accountId", "key", "name"} {
		if id := asStr(m[field]); id != "" {
			ids = append(ids, field+":"+id)
		}
	}
	return ids
}

func (c Client) hoursPerDay(ctx context.Context) float64 {
	var res struct {
		TimeTrackingConfiguration struct{ WorkingHoursPerDay float64 }
	}
	if c.Request(ctx, "GET", c.apiPrefix()+"/configuration", nil, &res) != nil || res.TimeTrackingConfiguration.WorkingHoursPerDay <= 0 {
		return 8
	}
	return res.TimeTrackingConfiguration.WorkingHoursPerDay
}

func (c Client) Worklogs(ctx context.Context, from, to string) (WorklogPeriod, error) {
	start, err := time.Parse(time.DateOnly, from)
	if err != nil {
		return WorklogPeriod{}, errors.New("Invalid date")
	}
	end, err := time.Parse(time.DateOnly, to)
	if err != nil || end.Before(start) || end.Sub(start) > 62*24*time.Hour {
		return WorklogPeriod{}, errors.New("Invalid date")
	}
	out := WorklogPeriod{Worklogs: []Worklog{}, HoursPerDay: 8}
	var mine []string
	var issues []IssueRef
	jql := fmt.Sprintf(`worklogAuthor = currentUser() AND worklogDate >= "%s" AND worklogDate <= "%s" ORDER BY key`, from, to)
	err = parallel(ctx, 3, 3, func(ctx context.Context, i int) error {
		var err error
		switch i {
		case 0:
			_, mine, err = c.Myself(ctx)
		case 1:
			out.HoursPerDay = c.hoursPerDay(ctx)
		case 2:
			issues, err = c.issueRefs(ctx, jql, 1000)
		}
		return err
	})
	if err != nil {
		return WorklogPeriod{}, err
	}
	found := make([][]Worklog, len(issues))
	err = parallel(ctx, len(issues), 6, func(ctx context.Context, i int) error {
		rows, err := c.issueWorklogs(ctx, issues[i], start, end, mine)
		found[i] = rows
		return err
	})
	if err != nil {
		return WorklogPeriod{}, err
	}
	out.Worklogs = append(out.Worklogs, slices.Concat(found...)...)
	slices.SortFunc(out.Worklogs, func(a, b Worklog) int {
		return cmp.Or(cmp.Compare(a.Started, b.Started), cmp.Compare(a.ID, b.ID))
	})
	return out, nil
}

func (c Client) IssueWorklogs(ctx context.Context, key string) ([]Worklog, error) {
	if !validID.MatchString(key) {
		return nil, errors.New("Invalid issue key")
	}
	_, mine, err := c.Myself(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := c.issueWorklogs(ctx, IssueRef{Key: key}, time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC), time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC), mine)
	slices.Reverse(rows)
	return rows, err
}

func (c Client) issueWorklogs(ctx context.Context, issue IssueRef, from, to time.Time, mine []string) ([]Worklog, error) {
	out := []Worklog{}
	for start := 0; ; {
		q := url.Values{"startAt": {fmt.Sprint(start)}, "maxResults": {"1000"}}
		if c.AuthType != "server" {
			q.Set("startedAfter", fmt.Sprint(from.Add(-24*time.Hour).UnixMilli()))
			q.Set("startedBefore", fmt.Sprint(to.Add(48*time.Hour).UnixMilli()))
		}
		var res struct {
			Worklogs []map[string]any
			Total    int
		}
		if err := c.Request(ctx, "GET", c.apiPrefix()+"/issue/"+url.PathEscape(issue.Key)+"/worklog?"+q.Encode(), nil, &res); err != nil {
			return nil, err
		}
		for _, raw := range res.Worklogs {
			started := asStr(raw["started"])
			if len(started) < 10 || started[:10] < from.Format(time.DateOnly) || started[:10] > to.Format(time.DateOnly) {
				continue
			}
			if !slices.ContainsFunc(userIDs(raw["author"]), func(id string) bool { return slices.Contains(mine, id) }) {
				continue
			}
			seconds := 0
			if n := asIntPtr(raw["timeSpentSeconds"]); n != nil {
				seconds = *n
			}
			out = append(out, Worklog{ID: asStr(raw["id"]), Key: issue.Key, Title: issue.Title, Date: started[:10], Started: started, Seconds: seconds, Comment: parseDescription(raw["comment"])})
		}
		start += len(res.Worklogs)
		if len(res.Worklogs) == 0 || start >= res.Total {
			return out, nil
		}
	}
}

func (c Client) issueRefs(ctx context.Context, jql string, limit int) ([]IssueRef, error) {
	out := []IssueRef{}
	cursor := ""
	for {
		rows, next, err := c.search(ctx, jql, []string{"summary", "issuetype"}, min(100, limit), cursor)
		if err != nil {
			return nil, err
		}
		for _, raw := range rows {
			fields := asMap(raw["fields"])
			out = append(out, IssueRef{Key: asStr(raw["key"]), Title: asStr(fields["summary"]), Type: asStr(asMap(fields["issuetype"])["name"])})
		}
		if next == "" || len(out) >= limit {
			return out[:min(limit, len(out))], nil
		}
		cursor = next
	}
}

func (c Client) PickIssues(ctx context.Context, query string) ([]IssueRef, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return c.issueRefs(ctx, "issuekey in issueHistory() ORDER BY lastViewed DESC", 20)
	}
	var res struct {
		Sections []struct {
			Issues []struct{ Key, SummaryText, Summary string }
		}
	}
	q := url.Values{"query": {query}, "showSubTasks": {"true"}, "showSubTaskParent": {"true"}, "currentJQL": {"ORDER BY updated DESC"}}
	if err := c.Request(ctx, "GET", c.apiPrefix()+"/issue/picker?"+q.Encode(), nil, &res); err != nil {
		return nil, err
	}
	out := []IssueRef{}
	seen := map[string]bool{}
	for _, section := range res.Sections {
		for _, issue := range section.Issues {
			if issue.Key != "" && !seen[issue.Key] {
				seen[issue.Key] = true
				out = append(out, IssueRef{Key: issue.Key, Title: cmp.Or(issue.SummaryText, issue.Summary)})
			}
		}
	}
	c.fillIssueTypes(ctx, out)
	return out, nil
}

func (c Client) fillIssueTypes(ctx context.Context, issues []IssueRef) {
	keys := []string{}
	for _, issue := range issues {
		if validID.MatchString(issue.Key) {
			keys = append(keys, strconv.Quote(issue.Key))
		}
	}
	if len(keys) == 0 {
		return
	}
	found, err := c.issueRefs(ctx, "issuekey in ("+strings.Join(keys, ", ")+")", len(keys))
	if err != nil {
		return
	}
	types := map[string]string{}
	for _, issue := range found {
		types[issue.Key] = issue.Type
	}
	for i := range issues {
		issues[i].Type = types[issues[i].Key]
	}
}

func worklogStart(date string, now time.Time) (string, error) {
	day, err := time.ParseInLocation(time.DateOnly, date, now.Location())
	if err != nil {
		return "", errors.New("Invalid date")
	}
	at := day.Add(12 * time.Hour)
	if at.After(now) && now.Format(time.DateOnly) == date {
		at = now
	}
	return at.Format("2006-01-02T15:04:05.000-0700"), nil
}

func (c Client) SaveWorklog(ctx context.Context, change WorklogChange, now time.Time) WorklogResult {
	result := WorklogResult{Saved: []string{}}
	fail := func(err error) WorklogResult {
		result.Error = err.Error()
		return result
	}
	if !validID.MatchString(change.Key) || change.ID != "" && (!worklogID.MatchString(change.ID) || !validID.MatchString(change.FromKey)) {
		return fail(errors.New("Choose a Jira issue"))
	}
	if change.Seconds < 60 || change.Seconds > 24*3600 {
		return fail(errors.New("Enter between 1 minute and 24 hours"))
	}
	if len(change.Dates) == 0 || len(change.Dates) > 62 || change.ID != "" && len(change.Dates) != 1 {
		return fail(errors.New("Choose the dates"))
	}
	starts := make([]string, len(change.Dates))
	for i, date := range change.Dates {
		start, err := worklogStart(date, now)
		if err != nil {
			return fail(err)
		}
		if strings.HasPrefix(change.Started, date+"T") {
			start = change.Started
		}
		starts[i] = start
	}
	moved := change.ID != "" && change.FromKey != change.Key
	source := c.worklogKey(change.FromKey, change.ID)
	var pending worklogMove
	var resumed bool
	if change.ID != "" {
		defer lockWorklog(source)()
		if pending, resumed = pendingWorklog(source); resumed && pending.key != change.Key {
			if err := c.DeleteWorklog(ctx, pending.key, pending.id); err != nil && !missingWorklog(err) {
				return fail(fmt.Errorf("The time was already added to %s, and that entry was not removed: %w", pending.key, err))
			}
			rememberWorklog(source, nil)
			resumed = false
		}
	}
	for i, start := range starts {
		q := url.Values{"adjustEstimate": {"auto"}}
		if change.Remaining != nil {
			q.Set("adjustEstimate", "leave")
			if i == len(starts)-1 {
				q.Set("adjustEstimate", "new")
				q.Set("newEstimate", fmt.Sprintf("%dm", max(0, *change.Remaining)/60))
			}
		}
		method, path := "POST", c.apiPrefix()+"/issue/"+url.PathEscape(change.Key)+"/worklog"
		if change.ID != "" && !moved {
			method, path = "PUT", path+"/"+change.ID
		} else if resumed {
			method, path = "PUT", path+"/"+pending.id
		}
		body := map[string]any{"started": start, "timeSpentSeconds": change.Seconds, "comment": c.toBodyValue(strings.TrimSpace(change.Comment))}
		if strings.TrimSpace(change.Comment) == "" && c.AuthType != "server" {
			body["comment"] = map[string]any{"type": "doc", "version": 1, "content": []any{}}
		}
		content, err := json.Marshal(body)
		if err != nil {
			return fail(err)
		}
		if !resumed || pending.body != string(content) {
			if resumed && pending.id == "" {
				return fail(fmt.Errorf("The time was already added to %s. Check that entry in Jira.", pending.key))
			}
			var saved struct{ ID string }
			var out any
			if moved && !resumed {
				out = &saved
			}
			var unreadable *tracker.InvalidJSONError
			if err := c.Request(ctx, method, path+"?"+q.Encode(), body, out); err != nil && !errors.As(err, &unreadable) {
				return fail(err)
			}
			if !worklogID.MatchString(saved.ID) {
				saved.ID = ""
			}
			if moved {
				if !resumed {
					pending = worklogMove{key: change.Key, id: saved.ID}
				}
				pending.body = string(content)
				rememberWorklog(source, &pending)
			}
		}
		result.Saved = append(result.Saved, change.Dates[i])
	}
	if moved {
		if err := c.DeleteWorklog(ctx, change.FromKey, change.ID); err != nil && !missingWorklog(err) {
			result.Moved = change.Key
			return fail(fmt.Errorf("The time was added to %s, but the old entry in %s was not removed: %w", change.Key, change.FromKey, err))
		}
	}
	result.OK = true
	return result
}

func (c Client) DeleteWorklog(ctx context.Context, key, id string) error {
	if !validID.MatchString(key) || !worklogID.MatchString(id) {
		return errors.New("Invalid work entry")
	}
	err := c.Request(ctx, "DELETE", c.apiPrefix()+"/issue/"+url.PathEscape(key)+"/worklog/"+id+"?adjustEstimate=auto", nil, nil)
	if err == nil || missingWorklog(err) {
		rememberWorklog(c.worklogKey(key, id), nil)
	}
	return err
}
