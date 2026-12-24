package jira

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const boardIssueLimit = 1000

type BoardFilter struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	JQL  string `json:"jql"`
}

type BoardConfig struct {
	ID           int           `json:"id"`
	Name         string        `json:"name"`
	Type         string        `json:"type"`
	Rank         int           `json:"rank,omitempty"`
	Columns      []BoardColumn `json:"columns"`
	QuickFilters []BoardFilter `json:"quickFilters"`
	LaneStrategy string        `json:"laneStrategy"`
	Lanes        []BoardFilter `json:"lanes"`
	SubQuery     string        `json:"subQuery,omitempty"`
}

type BoardScope struct {
	Board    int           `json:"board"`
	Sprint   int           `json:"sprint"`
	Type     string        `json:"type"`
	SubQuery string        `json:"subQuery"`
	Columns  []BoardColumn `json:"columns"`
	Filters  []string      `json:"filters"`
	Query    string        `json:"query"`
	Lanes    []BoardFilter `json:"lanes"`
}

type BoardView struct {
	Issues    []Issue           `json:"issues"`
	Total     int               `json:"total"`
	LaneByKey map[string]string `json:"laneByKey,omitempty"`
}

func (c Client) BoardConfig(ctx context.Context, board int) (BoardConfig, error) {
	id := strconv.Itoa(board)
	out := BoardConfig{ID: board, Columns: []BoardColumn{}, QuickFilters: []BoardFilter{}, Lanes: []BoardFilter{}}
	var editor struct {
		RapidListConfig struct {
			MappedColumns []struct {
				Name            string
				IsKanPlanColumn bool
			}
		}
		QuickFilterConfig struct {
			QuickFilters []struct {
				ID    json.Number
				Name  string
				Query string
			}
		}
		SwimlanesConfig struct {
			SwimlaneStrategy string
			Swimlanes        []struct {
				ID        json.Number
				Name      string
				Query     string
				IsDefault bool
			}
		}
	}
	var view struct {
		CurrentViewConfig struct {
			SwimlaneStrategy string
			QuickFilters     []struct {
				ID    json.Number
				Name  string
				Query string
			}
			Swimlanes []struct {
				ID        json.Number
				Name      string
				Query     string
				IsDefault bool
			}
		}
	}
	var filters struct {
		Values []struct {
			ID   json.Number
			Name string
			JQL  string
		}
	}
	var filterErr error
	var wait sync.WaitGroup
	wait.Go(func() {
		_ = c.Request(ctx, "GET", "/rest/greenhopper/1.0/rapidviewconfig/editmodel.json?rapidViewId="+id, nil, &editor)
	})
	wait.Go(func() {
		if c.AuthType == "server" {
			_ = c.Request(ctx, "GET", "/rest/greenhopper/1.0/xboard/config.json?rapidViewId="+id, nil, &view)
		}
	})
	wait.Go(func() {
		filterErr = c.Request(ctx, "GET", "/rest/agile/1.0/board/"+id+"/quickfilter?maxResults=100", nil, &filters)
	})
	var cfg map[string]any
	err := c.Request(ctx, "GET", "/rest/agile/1.0/board/"+id+"/configuration", nil, &cfg)
	wait.Wait()
	if err != nil {
		return out, err
	}
	out.Name = asStr(cfg["name"])
	out.Type = asStr(cfg["type"])
	out.SubQuery = asStr(asMap(cfg["subQuery"])["query"])
	order := parseBoardOrder(cfg)
	out.Rank = order.Rank
	columns := order.Columns
	if out.Type == "kanban" && len(columns) > 1 {
		mapped := editor.RapidListConfig.MappedColumns
		if len(mapped) > 0 && mapped[0].IsKanPlanColumn && mapped[0].Name == columns[0].Name || c.backlogHidden(ctx, id, columns[0]) {
			columns = columns[1:]
		}
	}
	for _, column := range columns {
		if len(column.StatusIDs) > 0 {
			out.Columns = append(out.Columns, column)
		}
	}
	if filterErr == nil {
		for _, item := range filters.Values {
			out.QuickFilters = append(out.QuickFilters, BoardFilter{ID: item.ID.String(), Name: item.Name, JQL: item.JQL})
		}
	}
	if len(out.QuickFilters) == 0 {
		for _, item := range editor.QuickFilterConfig.QuickFilters {
			out.QuickFilters = append(out.QuickFilters, BoardFilter{ID: item.ID.String(), Name: item.Name, JQL: item.Query})
		}
	}
	if len(out.QuickFilters) == 0 {
		for _, item := range view.CurrentViewConfig.QuickFilters {
			out.QuickFilters = append(out.QuickFilters, BoardFilter{ID: item.ID.String(), Name: item.Name, JQL: item.Query})
		}
	}
	if editor.SwimlanesConfig.SwimlaneStrategy == "" {
		editor.SwimlanesConfig.SwimlaneStrategy = view.CurrentViewConfig.SwimlaneStrategy
		editor.SwimlanesConfig.Swimlanes = view.CurrentViewConfig.Swimlanes
	}
	out.LaneStrategy = editor.SwimlanesConfig.SwimlaneStrategy
	for _, lane := range editor.SwimlanesConfig.Swimlanes {
		item := BoardFilter{ID: lane.ID.String(), Name: lane.Name, JQL: strings.TrimSpace(lane.Query)}
		if lane.IsDefault {
			item.JQL = ""
		}
		out.Lanes = append(out.Lanes, item)
	}
	return out, nil
}

var backlogNames = []string{"backlog", "бэклог", "беклог", "список задач", "журнал пожеланий"}

func (c Client) backlogHidden(ctx context.Context, board string, column BoardColumn) bool {
	if c.AuthType != "server" || len(column.StatusIDs) == 0 || !slices.Contains(backlogNames, strings.ToLower(strings.TrimSpace(column.Name))) {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var res struct {
		ColumnsData struct {
			Columns []struct {
				StatusIDs []json.Number
			}
		}
	}
	if c.Request(ctx, "GET", "/rest/greenhopper/1.0/xboard/work/allData.json?rapidViewId="+board, nil, &res) != nil {
		return false
	}
	shown := 0
	for _, item := range res.ColumnsData.Columns {
		for _, id := range item.StatusIDs {
			shown++
			if slices.Contains(column.StatusIDs, id.String()) {
				return false
			}
		}
	}
	return shown > 0
}

func boardJQL(scope BoardScope, column int) (string, error) {
	var statuses []string
	for i, item := range scope.Columns {
		if column < 0 || i == column {
			statuses = append(statuses, item.StatusIDs...)
		}
	}
	for _, id := range statuses {
		if _, err := strconv.Atoi(id); err != nil {
			return "", errors.New("Invalid board status")
		}
	}
	var clauses []string
	if len(statuses) > 0 {
		clauses = append(clauses, "status in ("+strings.Join(statuses, ", ")+")")
	}
	if scope.Type == "scrum" {
		if scope.Sprint > 0 {
			clauses = append(clauses, "sprint = "+strconv.Itoa(scope.Sprint))
		} else {
			clauses = append(clauses, "sprint in openSprints()")
		}
	} else if scope.SubQuery != "" {
		clauses = append(clauses, "("+scope.SubQuery+")")
	}
	return strings.Join(clauses, " AND "), nil
}

func narrowJQL(base string, scope BoardScope) string {
	clauses := []string{}
	if base != "" {
		clauses = append(clauses, base)
	}
	for _, filter := range scope.Filters {
		if filter = strings.TrimSpace(filter); filter != "" {
			clauses = append(clauses, "("+filter+")")
		}
	}
	query := strings.TrimSpace(scope.Query)
	if custom, ok := strings.CutPrefix(query, "jql:"); ok {
		if custom = strings.TrimSpace(custom); custom != "" {
			clauses = append(clauses, "("+custom+")")
		}
	} else if query != "" {
		clauses = append(clauses, "text ~ "+escapeJQLString(query))
	}
	return strings.Join(clauses, " AND ")
}

func (c Client) boardPage(ctx context.Context, board int, jql string, fields []string, start, limit int) ([]map[string]any, int, error) {
	q := url.Values{"fields": {strings.Join(fields, ",")}, "maxResults": {strconv.Itoa(limit)}, "startAt": {strconv.Itoa(start)}}
	if jql != "" {
		q.Set("jql", jql)
	}
	var res struct {
		Issues []map[string]any
		Total  int
	}
	err := c.Request(ctx, "GET", "/rest/agile/1.0/board/"+strconv.Itoa(board)+"/issue?"+q.Encode(), nil, &res)
	return res.Issues, res.Total, err
}

func (c Client) boardAll(ctx context.Context, board int, jql string, fields []string) ([]map[string]any, int, error) {
	rows, total, err := c.boardPage(ctx, board, jql, fields, 0, 100)
	if err != nil || len(rows) == 0 || len(rows) >= total {
		return rows, max(total, len(rows)), err
	}
	size := len(rows)
	last := min(total, boardIssueLimit)
	pages := make([][]map[string]any, (last-1)/size+1)
	pages[0] = rows
	err = parallel(ctx, len(pages)-1, 4, func(ctx context.Context, i int) error {
		page, _, err := c.boardPage(ctx, board, jql, fields, (i+1)*size, size)
		pages[i+1] = page
		return err
	})
	return slices.Concat(pages...), total, err
}

func (c Client) BoardView(ctx context.Context, scope BoardScope, siteID, siteName string) (BoardView, error) {
	base, err := boardJQL(scope, -1)
	if err != nil {
		return BoardView{}, err
	}
	fields := slices.DeleteFunc(slices.Clone(jiraSearchFields), func(name string) bool {
		return name == "description" || name == "watches" || name == "resolution" || name == "versions"
	})
	out := BoardView{Issues: []Issue{}}
	jql := narrowJQL(base, scope)
	var rows []map[string]any
	var tasks []func(context.Context) error
	tasks = append(tasks, func(ctx context.Context) error {
		var err error
		rows, out.Total, err = c.boardAll(ctx, scope.Board, jql, fields)
		return err
	})
	lanes := make([]map[string]bool, len(scope.Lanes))
	for i, lane := range scope.Lanes {
		if lane.JQL == "" {
			continue
		}
		tasks = append(tasks, func(ctx context.Context) error {
			keys, _, err := c.boardAll(ctx, scope.Board, strings.Join(slices.DeleteFunc([]string{jql, "(" + lane.JQL + ")"}, func(v string) bool { return v == "" }), " AND "), []string{"id"})
			lanes[i] = map[string]bool{}
			for _, row := range keys {
				lanes[i][asStr(row["key"])] = true
			}
			return err
		})
	}
	if err := parallel(ctx, len(tasks), 5, func(ctx context.Context, i int) error { return tasks[i](ctx) }); err != nil {
		return BoardView{}, err
	}
	for _, raw := range rows {
		out.Issues = append(out.Issues, c.mapIssue(raw, siteID, siteName))
	}
	if len(scope.Lanes) > 0 {
		out.LaneByKey = map[string]string{}
		for _, issue := range out.Issues {
			for i, lane := range scope.Lanes {
				if lane.JQL == "" || lanes[i][issue.Key] {
					out.LaneByKey[issue.Key] = lane.ID
					break
				}
			}
		}
	}
	return out, nil
}

func (c Client) BoardTotals(ctx context.Context, scope BoardScope) ([]int, error) {
	totals := make([]int, len(scope.Columns))
	err := parallel(ctx, len(totals), 5, func(ctx context.Context, i int) error {
		jql, err := boardJQL(scope, i)
		if err != nil {
			return err
		}
		_, totals[i], err = c.boardPage(ctx, scope.Board, jql, []string{"id"}, 0, 0)
		return err
	})
	return totals, err
}

func (c Client) BoardStatusTimes(ctx context.Context, board int) map[string]string {
	out := map[string]string{}
	if c.AuthType != "server" {
		return out
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	var res struct {
		IssuesData struct {
			Issues []struct {
				Key          string
				TimeInColumn struct{ EnteredStatus int64 }
			}
		}
	}
	if c.Request(ctx, "GET", "/rest/greenhopper/1.0/xboard/work/allData.json?rapidViewId="+strconv.Itoa(board), nil, &res) != nil {
		return out
	}
	for _, issue := range res.IssuesData.Issues {
		if at := issue.TimeInColumn.EnteredStatus; at > 0 {
			out[issue.Key] = time.UnixMilli(at).UTC().Format(time.RFC3339)
		}
	}
	return out
}

func parallel(ctx context.Context, count, limit int, run func(context.Context, int) error) error {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	slots := make(chan struct{}, limit)
	var wait sync.WaitGroup
	for i := range count {
		slots <- struct{}{}
		if ctx.Err() != nil {
			break
		}
		wait.Go(func() {
			defer func() { <-slots }()
			if err := run(ctx, i); err != nil {
				cancel(err)
			}
		})
	}
	wait.Wait()
	return context.Cause(ctx)
}
