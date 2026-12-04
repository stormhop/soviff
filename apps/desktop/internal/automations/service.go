package automations

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"sync"
	"time"

	"github.com/google/uuid"
)

const schema = `CREATE TABLE IF NOT EXISTS automations(id TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS automation_runs(id TEXT PRIMARY KEY, automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE, data TEXT NOT NULL, definition TEXT NOT NULL,status TEXT GENERATED ALWAYS AS (json_extract(data,'$.status')) VIRTUAL);
CREATE INDEX IF NOT EXISTS automation_run_owner ON automation_runs(automation_id);
CREATE INDEX IF NOT EXISTS automation_run_status ON automation_runs(status);`

type Launch func(context.Context, Automation, *AutomationRun, func() error) error
type activeRun struct{ cancel context.CancelFunc }
type Service struct {
	active sync.Map
	db     *sql.DB
	write  Write
	launch Launch
	check  func(context.Context, string, string) error
	target func(Automation) (string, error)
	wake   chan struct{}
}

func New(db *sql.DB, write Write, target func(Automation) (string, error), launch Launch) (*Service, error) {
	if _, err := db.Exec(schema); err != nil {
		return nil, err
	}
	return &Service{db: db, write: write, target: target, launch: launch, check: runShell, wake: make(chan struct{}, 1)}, nil
}
func (s *Service) signal() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}
func (s *Service) List() ([]Automation, error) {
	return collect[Automation](s.db.Query(`SELECT json_set(a.data,'$.lastRun',json((SELECT data FROM automation_runs WHERE automation_id=a.id ORDER BY rowid DESC LIMIT 1))) FROM automations a ORDER BY json_extract(a.data,'$.name') COLLATE NOCASE`))
}
func (s *Service) Get(id string) (Automation, error) {
	return read[Automation](s.db.QueryRow("SELECT data FROM automations WHERE id=?", id))
}
func (s *Service) Runs(id string) ([]AutomationRun, error) {
	return collect[AutomationRun](s.db.Query("SELECT data FROM automation_runs WHERE automation_id=? ORDER BY rowid DESC", id))
}
func saveDefinition(tx *sql.Tx, a Automation) ([]Change, error) {
	a.LastRun = nil
	data, err := json.Marshal(a)
	if err != nil {
		return nil, err
	}
	_, err = tx.Exec("INSERT INTO automations(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data", a.ID, string(data))
	return []Change{{"automation.updated", a}}, err
}
func (s *Service) Action(action, id string, input Automation) (any, error) {
	var result any = true
	err := s.write(func(tx *sql.Tx) ([]Change, error) {
		now := time.Now().UTC()
		var a Automation
		if action != "create" {
			var err error
			a, err = read[Automation](tx.QueryRow("SELECT data FROM automations WHERE id=?", id))
			if err != nil {
				return nil, err
			}
		}
		switch action {
		case "delete":
			_, err := tx.Exec("DELETE FROM automations WHERE id=?", id)
			return []Change{{"automation.updated", map[string]string{"id": id}}}, err
		case "run-now":
			r, changes, err := enqueue(tx, a, now, now, true)
			result = r
			return changes, err
		case "pause", "resume":
			input = a
			input.Enabled = action == "resume"
		case "create", "update":
		default:
			return nil, errors.New("Unknown automation action")
		}
		input.ID = a.ID
		input.CreatedAt = a.CreatedAt
		if action == "create" {
			input.ID = uuid.NewString()
			input.CreatedAt = now
		}
		input.UpdatedAt = now
		if err := input.validate(now); err != nil {
			return nil, err
		}
		if a.Enabled && input.Enabled && a.Trigger == input.Trigger && a.Time == input.Time && a.Timezone == input.Timezone && a.Weekday == input.Weekday {
			input.NextRun = a.NextRun
		}
		result = input
		return saveDefinition(tx, input)
	})
	if err == nil {
		if action == "delete" {
			if active, ok := s.active.Load(id); ok {
				active.(*activeRun).cancel()
			}
		}
		s.signal()
	}
	return result, err
}
func enqueue(tx *sql.Tx, a Automation, at, now time.Time, manual bool) (AutomationRun, []Change, error) {
	r := AutomationRun{ID: uuid.NewString(), AutomationID: a.ID, WorkspaceID: a.WorkspaceID, Status: "queued", Manual: manual, ScheduledAt: at}
	if !manual && now.Sub(at) >= time.Duration(a.MissedRunGraceSec)*time.Second && now.Truncate(time.Second).After(at) {
		r.Status = "missed"
		r.Reason = "Missed-run grace expired"
		r.EndedAt = now
	}
	data, _ := json.Marshal(r)
	definition, _ := json.Marshal(a)
	_, err := tx.Exec("INSERT INTO automation_runs(id,automation_id,data,definition) VALUES(?,?,?,?)", r.ID, a.ID, string(data), string(definition))
	return r, []Change{{"automation.run.updated", r}}, err
}
func updateRun(tx *sql.Tx, r AutomationRun) ([]Change, error) {
	data, _ := json.Marshal(r)
	res, err := tx.Exec("UPDATE automation_runs SET data=? WHERE id=?", string(data), r.ID)
	if err == nil {
		count, err := res.RowsAffected()
		if err != nil || count == 0 {
			return nil, err
		}
	}
	return []Change{{"automation.run.updated", r}}, err
}
func (s *Service) save(r AutomationRun) error {
	return s.write(func(tx *sql.Tx) ([]Change, error) { return updateRun(tx, r) })
}
func (s *Service) Run(ctx context.Context) {
	var workers sync.WaitGroup
	defer workers.Wait()
	err := s.write(func(tx *sql.Tx) ([]Change, error) {
		runs, err := collect[AutomationRun](tx.Query("SELECT data FROM automation_runs WHERE status IN ('running','prechecking')"))
		if err != nil {
			return nil, err
		}
		var changes []Change
		for _, r := range runs {
			r.Status = "cancelled"
			r.Reason = "Hunklo was interrupted"
			r.EndedAt = time.Now().UTC()
			c, e := updateRun(tx, r)
			if e != nil {
				return nil, e
			}
			changes = append(changes, c...)
		}
		return changes, nil
	})
	if err != nil {
		log.Print(err)
		return
	}
	for ctx.Err() == nil {
		delay, err := s.tick(ctx, &workers)
		if err != nil {
			log.Print("Automation scheduler: ", err)
			delay = time.Second
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
		case <-s.wake:
		case <-timer.C:
		}
		timer.Stop()
	}
}
func (s *Service) tick(ctx context.Context, workers *sync.WaitGroup) (time.Duration, error) {
	next := time.Now().Add(time.Minute)
	defs, err := collect[Automation](s.db.Query("SELECT data FROM automations WHERE json_extract(data,'$.enabled')"))
	if err != nil {
		return 0, err
	}
	for _, a := range defs {
		if !a.NextRun.After(time.Now()) {
			err = s.write(func(tx *sql.Tx) ([]Change, error) {
				current, e := read[Automation](tx.QueryRow("SELECT data FROM automations WHERE id=?", a.ID))
				if errors.Is(e, sql.ErrNoRows) {
					return nil, nil
				}
				if e != nil {
					return nil, e
				}
				now := time.Now().UTC()
				if !current.Enabled || current.NextRun.After(now) {
					return nil, nil
				}
				var events []Change
				for i := 0; i < 32 && !current.NextRun.After(now); i++ {
					_, c, e := enqueue(tx, current, current.NextRun, now, false)
					if e != nil {
						return nil, e
					}
					events = append(events, c...)
					current.NextRun, e = current.next(current.NextRun)
					if e != nil {
						return nil, e
					}
				}
				a = current
				c, e := saveDefinition(tx, current)
				return append(events, c...), e
			})
			if err != nil {
				return 0, err
			}
		}
		if a.NextRun.Before(next) {
			next = a.NextRun
		}
	}
	for ctx.Err() == nil {
		var r AutomationRun
		var a Automation
		err := s.write(func(tx *sql.Tx) ([]Change, error) {
			var raw, def []byte
			err := tx.QueryRow(`SELECT data,definition FROM automation_runs q WHERE status='queued' AND NOT EXISTS(SELECT 1 FROM automation_runs b WHERE b.automation_id=q.automation_id AND b.status IN ('running','prechecking')) ORDER BY rowid LIMIT 1`).Scan(&raw, &def)
			if errors.Is(err, sql.ErrNoRows) {
				return nil, nil
			}
			if err != nil {
				return nil, err
			}
			if err = json.Unmarshal(raw, &r); err != nil {
				return nil, err
			}
			if err = json.Unmarshal(def, &a); err != nil {
				return nil, err
			}
			r.StartedAt = time.Now().UTC()
			r.Status = "running"
			if !r.Manual && a.Precheck != "" {
				r.Status = "prechecking"
			}
			return updateRun(tx, r)
		})
		if err != nil {
			return 0, err
		}
		if r.ID == "" {
			break
		}
		runCtx, cancel := context.WithCancel(ctx)
		active := &activeRun{cancel}
		s.active.Store(a.ID, active)
		workers.Go(func() {
			defer s.signal()
			defer cancel()
			defer s.active.CompareAndDelete(a.ID, active)
			if _, err := s.Get(a.ID); errors.Is(err, sql.ErrNoRows) {
				return
			} else if err != nil {
				r.Status = "failed"
				r.Reason = err.Error()
				r.EndedAt = time.Now().UTC()
				if e := s.save(r); e != nil {
					log.Print(e)
				}
				return
			}
			s.execute(runCtx, a, r)
		})
	}
	return time.Until(next), nil
}
func (s *Service) execute(ctx context.Context, a Automation, r AutomationRun) {
	var err error
	if r.Status == "prechecking" {
		var dir string
		dir, err = s.target(a)
		if err == nil {
			checkCtx, cancel := context.WithTimeout(ctx, time.Duration(a.PrecheckTimeoutSec)*time.Second)
			err = s.check(checkCtx, a.Precheck, dir)
			if checkCtx.Err() != nil {
				err = checkCtx.Err()
			}
			cancel()
		}
		if err != nil {
			r.Status = "skipped"
		} else {
			r.Status = "running"
			err = s.save(r)
			if err != nil {
				r.Status = "failed"
			}
		}
	}
	if err == nil {
		runCtx, cancel := context.WithTimeout(ctx, time.Duration(a.TimeoutSec)*time.Second)
		err = s.launch(runCtx, a, &r, func() error { return s.save(r) })
		if runCtx.Err() != nil {
			err = runCtx.Err()
		}
		cancel()
		if err == nil {
			r.Status = "succeeded"
		} else {
			r.Status = "failed"
		}
	}
	if ctx.Err() != nil || errors.Is(err, context.Canceled) {
		r.Status = "cancelled"
	}
	if err != nil {
		r.Reason = err.Error()
	}
	r.EndedAt = time.Now().UTC()
	if e := s.save(r); e != nil {
		log.Print(fmt.Errorf("Save automation result: %w", e))
	}
}
func (s *Service) PreviousChat(a Automation) (string, error) {
	var id string
	err := s.db.QueryRow(`SELECT json_extract(data,'$.threadId') FROM automation_runs WHERE automation_id=? AND json_extract(data,'$.workspaceId')=? AND json_extract(definition,'$.agent')=? AND json_extract(data,'$.threadId')!='' ORDER BY rowid DESC LIMIT 1`, a.ID, a.WorkspaceID, a.Agent).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return id, err
}
