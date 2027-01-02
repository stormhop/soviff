package store

import (
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"modernc.org/sqlite"
)

type ActivityPageRequest struct {
	Page        int      `json:"page"`
	Limit       int      `json:"limit"`
	Sources     []string `json:"sources"`
	Status      string   `json:"status"`
	UnreadsOnly bool     `json:"unreadsOnly"`
	Query       string   `json:"query"`
	Anchor      string   `json:"anchor"`
}

type ActivityPage struct {
	IncomingPage int        `json:"incomingPage,omitempty"`
	Items        []Activity `json:"items"`
	Total        int        `json:"total"`
	Unread       int        `json:"unread"`
	Waiting      int        `json:"waiting"`
	Anchor       string     `json:"anchor"`
	Incoming     *Activity  `json:"incoming,omitempty"`
	NewCount     int        `json:"newCount"`
}

type ActivitySummary struct {
	Unread   int                       `json:"unread"`
	Services map[string]map[string]int `json:"services"`
	Waiting  []Activity                `json:"waiting"`
	Latest   *Activity                 `json:"latest,omitempty"`
}

const visibleWorkspaces = `(workspace_id IS NULL OR workspace_id IN (SELECT w.id FROM workspaces w JOIN projects p ON p.id=w.project_id WHERE p.hidden_at IS NULL AND json_extract(w.data,'$.hiddenAt') IS NULL))`
const pendingResponse = `(kind IN ('approval','question') AND resolved_at='')`
const unreadEvent = `(read_at='' OR ` + pendingResponse + `)`
const localEvents = `SELECT id,coalesce(workspace_id,'') workspace_id,thread_id,kind,title,body,created_at,read_at,resolved_at,tab_id,
coalesce((SELECT provider FROM threads WHERE id=activity.thread_id),'') provider,
'' service,'' space_id,'' account_id,'' project_id,'' context,'' item,'' actor,'' url,0 count,
rtrim(created_at,'Z') moment FROM activity WHERE cleared=0 AND ` + visibleWorkspaces
const remoteEvents = `SELECT id,'' workspace_id,'' thread_id,kind,title,body,created_at,read_at,'' resolved_at,'' tab_id,
'' provider,service,space_id,account_id,project_id,context,item,actor,url,count,
rtrim(created_at,'Z') moment FROM service_activity WHERE cleared=0`
const allEvents = localEvents + " UNION ALL " + remoteEvents
const newest = " ORDER BY moment DESC,id DESC"
const eventColumns = "id,workspace_id,thread_id,kind,title,body,created_at,read_at,resolved_at,tab_id,provider,service,space_id,account_id,project_id,context,item,actor,url,count"

func init() {
	sqlite.MustRegisterDeterministicScalarFunction("unicode_lower", 1, func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
		text, _ := args[0].(string)
		return strings.ToLower(text), nil
	})
}

type activityReader interface {
	Query(string, ...any) (*sql.Rows, error)
}

func readActivities(db activityReader, source, suffix string, args ...any) ([]Activity, error) {
	rows, err := db.Query("SELECT "+eventColumns+" FROM ("+source+") "+suffix, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Activity{}
	for rows.Next() {
		var a Activity
		if err := rows.Scan(&a.ID, &a.WorkspaceID, &a.ThreadID, &a.Kind, &a.Title, &a.Body, &a.CreatedAt, &a.ReadAt, &a.ResolvedAt, &a.TabID, &a.Provider, &a.Service, &a.SpaceID, &a.AccountID, &a.ProjectID, &a.Context, &a.Item, &a.Actor, &a.URL, &a.Count); err != nil {
			return nil, err
		}
		list = append(list, a)
	}
	return list, rows.Err()
}

func firstActivity(db activityReader, source, suffix string, args ...any) (*Activity, error) {
	rows, err := readActivities(db, source, suffix+" LIMIT 1", args...)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	return &rows[0], nil
}

func (s *Store) ActivitySummary() (ActivitySummary, error) {
	var result ActivitySummary
	waiting, err := readActivities(s.db, localEvents, "WHERE "+pendingResponse+newest)
	if err != nil {
		return result, err
	}
	result.Waiting = waiting
	result.Unread, err = s.UnreadActivity()
	if err != nil {
		return result, err
	}
	for _, item := range waiting {
		if item.ReadAt != "" {
			result.Unread++
		}
	}
	result.Latest, err = firstActivity(s.db, remoteEvents, "WHERE read_at=''"+newest)
	if err != nil {
		return result, err
	}
	rows, err := s.db.Query("SELECT space_id, service, count(*) FROM service_activity WHERE cleared=0 AND read_at='' GROUP BY space_id, service")
	if err != nil {
		return result, err
	}
	defer rows.Close()
	result.Services = make(map[string]map[string]int)
	for rows.Next() {
		var space, service string
		var count int
		if err := rows.Scan(&space, &service, &count); err != nil {
			return result, err
		}
		if result.Services[space] == nil {
			result.Services[space] = make(map[string]int)
		}
		result.Services[space][service] = count
	}
	return result, rows.Err()
}

type inboxBoundary struct{ local, remote int64 }

func parseBoundary(token string) (inboxBoundary, error) {
	a, b, ok := strings.Cut(token, ":")
	local, e1 := strconv.ParseInt(a, 10, 64)
	remote, e2 := strconv.ParseInt(b, 10, 64)
	if !ok || e1 != nil || e2 != nil || local < 0 || remote < 0 {
		return inboxBoundary{}, errors.New("Invalid activity boundary")
	}
	return inboxBoundary{local, remote}, nil
}

func (req ActivityPageRequest) filters() (string, []any, string) {
	where := "1"
	var args []any
	if len(req.Sources) > 0 {
		where = "service IN (?" + strings.Repeat(",?", len(req.Sources)-1) + ")"
		for _, source := range req.Sources {
			if source == "Agents" {
				source = ""
			}
			args = append(args, source)
		}
	}
	if q := strings.TrimSpace(req.Query); q != "" {
		where += ` AND (instr(unicode_lower(title||' '||body||' '||actor||' '||context||' '||item||' '||provider||' '||service),?)>0
   OR workspace_id IN (SELECT w.id FROM workspaces w JOIN projects p ON p.id=w.project_id WHERE instr(unicode_lower(coalesce(p.display_name,'')||' '||coalesce(w.display_name,'')),?)>0))`
		args = append(args, strings.ToLower(q), strings.ToLower(q))
	}
	lane := "1"
	switch req.Status {
	case "Needs you":
		lane = pendingResponse
	case "Failed":
		lane = "resolved_at='' AND instr(kind,'failed')>0"
	case "To do":
		lane = "resolved_at='' AND read_at='' AND NOT " + pendingResponse + " AND instr(kind,'failed')=0"
	case "Done":
		lane = "(resolved_at<>'' OR (read_at<>'' AND NOT " + pendingResponse + " AND instr(kind,'failed')=0))"
	}
	if req.UnreadsOnly {
		lane += " AND " + unreadEvent
	}
	return where, args, lane
}

func (s *Store) ActivityPage(req ActivityPageRequest) (ActivityPage, error) {
	result := ActivityPage{Items: []Activity{}, Anchor: req.Anchor}
	if req.Limit <= 0 || req.Limit > 100 {
		req.Limit = 20
	}
	tx, err := s.db.Begin()
	if err != nil {
		return result, err
	}
	defer tx.Rollback()
	var boundary inboxBoundary
	if req.Anchor == "" {
		err = tx.QueryRow("SELECT coalesce((SELECT max(rowid) FROM activity),0),coalesce((SELECT max(rowid) FROM service_activity),0)").Scan(&boundary.local, &boundary.remote)
		if err != nil {
			return result, err
		}
		result.Anchor = fmt.Sprintf("%d:%d", boundary.local, boundary.remote)
	} else {
		boundary, err = parseBoundary(req.Anchor)
		if err != nil {
			return result, err
		}
		err = tx.QueryRow("SELECT (SELECT count(*) FROM activity WHERE rowid>? AND cleared=0 AND "+visibleWorkspaces+")+(SELECT count(*) FROM service_activity WHERE rowid>? AND cleared=0)", boundary.local, boundary.remote).Scan(&result.NewCount)
		if err != nil {
			return result, err
		}
		if result.NewCount > 0 {
			result.Incoming, err = firstActivity(tx, localEvents+" AND rowid>? UNION ALL "+remoteEvents+" AND rowid>?", newest, boundary.local, boundary.remote)
			if err != nil {
				return result, err
			}
			item := result.Incoming
			var preceding int
			const ahead = `cleared=0 AND (rtrim(created_at,'Z'),id)>(rtrim(?,'Z'),?)`
			err = tx.QueryRow("SELECT (SELECT count(*) FROM activity WHERE "+ahead+" AND "+visibleWorkspaces+") + (SELECT count(*) FROM service_activity WHERE "+ahead+")", item.CreatedAt, item.ID, item.CreatedAt, item.ID).Scan(&preceding)
			if err != nil {
				return result, err
			}
			result.IncomingPage = preceding/req.Limit + 1
		}
	}
	source := localEvents + " AND rowid<=? UNION ALL " + remoteEvents + " AND rowid<=?"
	where, filters, lane := req.filters()
	args := append([]any{boundary.local, boundary.remote}, filters...)
	countSource := source
	if strings.TrimSpace(req.Query) == "" {
		countSource = `SELECT kind,read_at,resolved_at,'' service FROM activity WHERE rowid<=? AND cleared=0 AND ` + visibleWorkspaces + `
  UNION ALL SELECT kind,read_at,'' resolved_at,service FROM service_activity WHERE rowid<=? AND cleared=0`
	}
	counts := "SELECT count(*) FILTER(WHERE " + lane + "), count(*) FILTER(WHERE " + unreadEvent + "),count(*) FILTER(WHERE " + pendingResponse + ") FROM (" + countSource + ") WHERE " + where
	if err = tx.QueryRow(counts, args...).Scan(&result.Total, &result.Unread, &result.Waiting); err != nil {
		return result, err
	}
	page := max(1, req.Page)
	if result.Total == 0 || page-1 > (result.Total-1)/req.Limit {
		return result, nil
	}
	skip := (page - 1) * req.Limit
	size := min(req.Limit, result.Total-skip)
	descending := skip <= result.Total-skip-size
	order := newest
	if !descending {
		skip = result.Total - skip - size
		order = " ORDER BY moment ASC,id ASC"
	}
	result.Items, err = readActivities(tx, source, "WHERE "+where+" AND "+lane+order+" LIMIT ? OFFSET ?", append(args, size, skip)...)
	if !descending {
		slices.Reverse(result.Items)
	}
	return result, err
}

func (s *Store) ActivityRelated(id string) ([]Activity, error) {
	item, err := firstActivity(s.db, allEvents, "WHERE id=?", id)
	if err != nil || item == nil {
		return []Activity{}, err
	}
	if item.Service != "" && item.Item != "" {
		return readActivities(s.db, remoteEvents, "WHERE service=? AND space_id=? AND account_id=? AND project_id=? AND context=? AND item=? AND id<>?"+newest+" LIMIT 10", item.Service, item.SpaceID, item.AccountID, item.ProjectID, item.Context, item.Item, item.ID)
	}
	if item.ThreadID == "" {
		return []Activity{}, nil
	}
	return readActivities(s.db, localEvents, "WHERE workspace_id=? AND thread_id=? AND id<>?"+newest+" LIMIT 10", item.WorkspaceID, item.ThreadID, item.ID)
}
