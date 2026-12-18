package store

import (
	"cmp"
	"slices"
	"time"
)

type TeamStats struct {
	Elapsed     int64      `json:"elapsedMs"`
	FirstWorker int64      `json:"firstWorkerMs"`
	Busy        int64      `json:"busyMs"`
	Queue       int64      `json:"queueMs"`
	Peak        int        `json:"peak"`
	Average     float64    `json:"average"`
	Checks      string     `json:"checks"`
	Steps       []TeamStep `json:"steps"`
}

type TeamStep struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Role      string `json:"role"`
	Continued bool   `json:"continued,omitempty"`
	Retired   bool   `json:"retired,omitempty"`
	Duration  int64  `json:"durationMs"`
	Queue     int64  `json:"queueMs"`
	Input     int64  `json:"input"`
	Output    int64  `json:"output"`
	Cached    int64  `json:"cached"`
}

type teamEdge struct {
	at    int64
	delta int
}

func (s *TeamStats) concurrency(edges []teamEdge) {
	slices.SortFunc(edges, func(a, b teamEdge) int {
		if a.at == b.at {
			return a.delta - b.delta
		}
		return cmp.Compare(a.at, b.at)
	})
	var previous, work int64
	active := 0
	for _, edge := range edges {
		if active > 0 {
			s.Busy += edge.at - previous
			work += int64(active) * (edge.at - previous)
		}
		active += edge.delta
		s.Peak = max(s.Peak, active)
		previous = edge.at
	}
	if s.Busy > 0 {
		s.Average = float64(work) / float64(s.Busy)
	}
}

func (s *Store) TeamStats(run string, at time.Time) (TeamStats, error) {
	var out TeamStats
	tx, err := s.db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	var created string
	var waiting bool
	if err = tx.QueryRow(`SELECT p.createdAt,p.checks,NOT tr.stopped AND (p.assigning OR EXISTS(
 SELECT 1 FROM orch_tasks WHERE runId=tr.runId AND status IN ('pending','blocked','dispatched','ready')))
 FROM orch_team_plan p JOIN orch_team_runs tr USING(runId) WHERE p.runId=?`, run).Scan(&created, &out.Checks, &waiting); err != nil {
		return out, err
	}
	start := parseTime(created).UnixMilli()
	now := at.UnixMilli()
	end := start
	totals := map[string]TeamStep{}
	rows, err := tx.Query(`SELECT m.dispatchId,t.started_at,t.ended_at,COALESCE(u.input,0),COALESCE(u.output,0),COALESCE(u.cached,0)
 FROM orch_team_turns m JOIN turns t ON t.id=m.turnId LEFT JOIN usage_turn u ON u.id=t.id WHERE m.runId=?`, run)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var id, a, b string
		var input, output, cached int64
		if err = rows.Scan(&id, &a, &b, &input, &output, &cached); err != nil {
			rows.Close()
			return out, err
		}
		from, to := parseTime(a).UnixMilli(), now
		if b != "" {
			to = parseTime(b).UnixMilli()
		}
		start = min(start, from)
		end = max(end, to)
		step := totals[id]
		step.Duration += max(0, to-from)
		step.Input += input
		step.Output += output
		step.Cached += cached
		totals[id] = step
	}
	if err = rows.Err(); err != nil {
		return out, err
	}
	if coord, ok := totals[""]; ok {
		coord.Role = "coordinator"
		out.Steps = append(out.Steps, coord)
	}
	rows, err = tx.Query(`SELECT d.id,t.title,td.role,m.requestedAt,m.startedAt,m.endedAt,d.threadId,td.superseded
 FROM orch_dispatches d JOIN orch_team_dispatches td ON d.id=td.dispatchId
 JOIN orch_tasks t ON t.id=d.taskId JOIN orch_team_times m ON m.dispatchId=d.id WHERE d.runId=? ORDER BY d.rowid`, run)
	if err != nil {
		return out, err
	}
	seen := map[string]bool{}
	var edges []teamEdge
	first := now
	for rows.Next() {
		var id, title, role, requested, a, b, thread string
		var retired bool
		if err = rows.Scan(&id, &title, &role, &requested, &a, &b, &thread, &retired); err != nil {
			rows.Close()
			return out, err
		}
		from, to := parseTime(a).UnixMilli(), now
		if b != "" {
			to = parseTime(b).UnixMilli()
		}
		first = min(first, from)
		end = max(end, to)
		step := totals[id]
		step.Title, step.Role, step.ID = title, role, id
		step.Retired = retired
		if thread != "" {
			step.Continued = seen[thread]
			seen[thread] = true
		}
		step.Queue = max(0, from-parseTime(requested).UnixMilli())
		out.Queue += step.Queue
		step.Duration = max(0, to-from)
		out.Steps = append(out.Steps, step)
		if to > from {
			edges = append(edges, teamEdge{from, 1}, teamEdge{to, -1})
		}
	}
	if err = rows.Err(); err != nil {
		return out, err
	}
	rows, err = tx.Query(`SELECT t.id,t.title,q.role,q.requestedAt FROM orch_team_queue q JOIN orch_tasks t ON t.id=q.taskId
 WHERE q.runId=? AND q.requested=1 ORDER BY q.rowid`, run)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var step TeamStep
		var requested string
		if err = rows.Scan(&step.ID, &step.Title, &step.Role, &requested); err != nil {
			rows.Close()
			return out, err
		}
		step.Queue = max(0, now-parseTime(requested).UnixMilli())
		out.Queue += step.Queue
		out.Steps = append(out.Steps, step)
	}
	if err = rows.Err(); err != nil {
		return out, err
	}
	if waiting {
		end = now
	}
	out.Elapsed = max(0, end-start)
	out.FirstWorker = max(0, min(end, first)-start)
	out.concurrency(edges)
	return out, nil
}

func (s *Store) TeamTokens(run string) (map[string]int64, error) {
	rows, err := s.db.Query(`SELECT m.dispatchId,sum(u.input+u.output) FROM orch_team_turns m JOIN usage_turn u ON u.id=m.turnId
 WHERE m.runId=? GROUP BY m.dispatchId`, run)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := map[string]int64{}
	for rows.Next() {
		var id string
		var tokens int64
		if err = rows.Scan(&id, &tokens); err != nil {
			return nil, err
		}
		result[id] = tokens
	}
	return result, rows.Err()
}
