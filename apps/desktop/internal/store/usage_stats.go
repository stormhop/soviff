package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

const usageSchema = `
CREATE INDEX IF NOT EXISTS idx_turns_ended ON turns(ended_at);
CREATE TABLE usage_turn (
 id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, ended TEXT NOT NULL, provider TEXT NOT NULL,
 model TEXT NOT NULL, project_id TEXT NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL,
 cached INTEGER NOT NULL, cost REAL, source TEXT NOT NULL
);
CREATE INDEX usage_turn_period ON usage_turn(ended,provider);
CREATE TABLE usage_daily (
 day TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, project_id TEXT NOT NULL,
 input INTEGER NOT NULL, output INTEGER NOT NULL, cached INTEGER NOT NULL, cost REAL NOT NULL,
 reported REAL NOT NULL, inferred REAL NOT NULL, reported_turns INTEGER NOT NULL, inferred_turns INTEGER NOT NULL,
 turns INTEGER NOT NULL, PRIMARY KEY(day,provider,model,project_id)
);
CREATE TRIGGER usage_turn_daily AFTER INSERT ON usage_turn BEGIN
 INSERT INTO usage_daily VALUES(substr(NEW.ended,1,10),NEW.provider,NEW.model,NEW.project_id,
 NEW.input,NEW.output,NEW.cached,coalesce(NEW.cost,0),CASE WHEN NEW.source='provider' THEN NEW.cost ELSE 0 END,
 CASE WHEN NEW.source='pricing' THEN NEW.cost ELSE 0 END,NEW.source='provider',NEW.source='pricing',1)
 ON CONFLICT(day,provider,model,project_id) DO UPDATE SET
 input=input+excluded.input,output=output+excluded.output,cached=cached+excluded.cached,cost=cost+excluded.cost,
 reported=reported+excluded.reported,inferred=inferred+excluded.inferred,reported_turns=reported_turns+excluded.reported_turns,
 inferred_turns=inferred_turns+excluded.inferred_turns,turns=turns+1;
END;
CREATE TABLE usage_windows (account_key TEXT NOT NULL, minutes INTEGER NOT NULL, reset INTEGER NOT NULL,
 used REAL NOT NULL, observed TEXT NOT NULL, PRIMARY KEY(account_key,minutes,reset));
CREATE INDEX usage_windows_observed ON usage_windows(account_key,observed);
`

func initUsageStats(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var exists bool
	if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='usage_daily')").Scan(&exists); err != nil || exists {
		return err
	}
	if _, err = tx.Exec(usageSchema); err != nil {
		return err
	}
	rows, err := tx.Query(`SELECT t.id FROM turns t WHERE t.ended_at!='' AND NOT (
 substr(t.id,1,length(t.thread_id))=t.thread_id AND (length(t.id)>32 OR EXISTS(
 SELECT 1 FROM turns original WHERE original.id=substr(t.id,length(t.thread_id)+1)))) ORDER BY t.ended_at,t.id`)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return err
	}
	if err = rows.Close(); err != nil {
		return err
	}
	for _, id := range ids {
		if err = recordUsageTurn(tx, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func recordUsageTurn(tx *sql.Tx, id string) error {
	var thread, ended, provider, name, project, raw string
	var index int
	err := tx.QueryRow(`SELECT t.thread_id,t.ended_at,t.turn_index,h.provider,h.model,coalesce(w.project_id,nullif(h.repo,''),''),t.usage_json
 FROM turns t JOIN threads h ON h.id=t.thread_id LEFT JOIN workspaces w ON w.id=h.workspace_id WHERE t.id=?`, id).
		Scan(&thread, &ended, &index, &provider, &name, &project, &raw)
	if err != nil {
		return err
	}
	var u model.Usage
	if err = json.Unmarshal([]byte(raw), &u); err != nil {
		return err
	}
	if provider == "codex" && u.InputTokens+u.OutputTokens > 0 {
		var previous string
		err = tx.QueryRow(`SELECT p.usage_json FROM turns p LEFT JOIN usage_turn fact ON fact.id=p.id WHERE coalesce(fact.provider,'codex')='codex' AND p.thread_id=? AND p.turn_index<? AND p.ended_at!=''
 AND (coalesce(json_extract(p.usage_json,'$.inputTokens'),0)+coalesce(json_extract(p.usage_json,'$.outputTokens'),0))>0
 AND (NOT EXISTS(SELECT 1 FROM provider_turns WHERE local_turn=?) OR EXISTS(
 SELECT 1 FROM provider_turns a JOIN provider_turns b USING(remote_thread) WHERE a.local_turn=? AND b.local_turn=p.id))
 ORDER BY p.turn_index DESC LIMIT 1`, thread, index, id, id).Scan(&previous)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		var base model.Usage
		if previous != "" {
			if err = json.Unmarshal([]byte(previous), &base); err != nil {
				return err
			}
		}
		if u.InputTokens >= base.InputTokens && u.OutputTokens >= base.OutputTokens && u.CachedTokens >= base.CachedTokens {
			u.InputTokens -= base.InputTokens
			u.OutputTokens -= base.OutputTokens
			u.CachedTokens -= base.CachedTokens
		}
	}
	if provider == "claude" && (u.CostKnown || u.CostUSD > 0) {
		var previous float64
		err = tx.QueryRow(`SELECT coalesce(json_extract(p.usage_json,'$.costUSD'),0)
  FROM turns p LEFT JOIN usage_turn fact ON fact.id=p.id
  LEFT JOIN provider_turns prior ON prior.local_turn=p.id AND prior.remote_thread='claude-prompt'
  LEFT JOIN provider_turns current ON current.local_turn=? AND current.remote_thread='claude-prompt'
  WHERE p.thread_id=? AND p.turn_index<? AND p.ended_at!='' AND coalesce(fact.provider,'claude')='claude'
  AND (json_extract(p.usage_json,'$.costKnown') OR json_extract(p.usage_json,'$.costUSD')>0)
  AND (current.local_turn IS NULL OR json_extract(current.remote_turn,'$.session')=json_extract(prior.remote_turn,'$.session') OR substr(p.id,1,length(p.thread_id))=p.thread_id)
  ORDER BY p.turn_index DESC LIMIT 1`, id, thread, index).Scan(&previous)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if u.CostUSD >= previous {
			u.CostUSD -= previous
		}
	}
	cost, source := usagePrice(provider, name, u)
	_, err = tx.Exec(`INSERT INTO usage_turn VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`, id, thread, ended, provider, name, project, u.InputTokens, u.OutputTokens, u.CachedTokens, cost, source)
	return err
}

type UsageBucket struct {
	Day           string  `json:"day"`
	Provider      string  `json:"provider"`
	Model         string  `json:"model"`
	Project       string  `json:"project"`
	Tokens        int64   `json:"tokens"`
	Turns         int     `json:"turns"`
	Reported      float64 `json:"reported"`
	Inferred      float64 `json:"inferred"`
	ReportedTurns int     `json:"reportedTurns"`
	InferredTurns int     `json:"inferredTurns"`
}

type UsageSession struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	WorkspaceID string `json:"workspaceId"`
	Workspace   string `json:"workspace"`
	UsageBucket
}

type UsageStats struct {
	Start    string         `json:"start"`
	Chats    int            `json:"chats"`
	Daily    []UsageBucket  `json:"daily"`
	Sessions []UsageSession `json:"sessions"`
}

func (s *Store) UsageStats(ctx context.Context, days int, provider string, now time.Time) (UsageStats, error) {
	out := UsageStats{Daily: []UsageBucket{}, Sessions: []UsageSession{}}
	if days != 7 && days != 30 && days != 90 {
		return out, errors.New("Invalid usage period")
	}
	out.Start = now.UTC().AddDate(0, 0, 1-days).Format(time.DateOnly)
	end := now.UTC().AddDate(0, 0, 1).Format(time.DateOnly)
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	args := []any{out.Start, end, provider, provider}
	rows, err := tx.QueryContext(ctx, `SELECT day,provider,model,CASE WHEN EXISTS(SELECT 1 FROM projects other WHERE other.display_name=p.display_name AND other.id!=p.id) THEN p.path ELSE coalesce(nullif(p.display_name,''),d.project_id) END,input+output,turns,reported,inferred,reported_turns,inferred_turns
 FROM usage_daily d LEFT JOIN projects p ON p.id=d.project_id OR p.path=d.project_id WHERE day>=? AND day<? AND (?='' OR provider=?) ORDER BY day,provider,model,project_id`, args...)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var b UsageBucket
		if err = rows.Scan(&b.Day, &b.Provider, &b.Model, &b.Project, &b.Tokens, &b.Turns, &b.Reported, &b.Inferred, &b.ReportedTurns, &b.InferredTurns); err != nil {
			rows.Close()
			return out, err
		}
		out.Daily = append(out.Daily, b)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return out, err
	}
	if err = rows.Close(); err != nil {
		return out, err
	}
	const period = "u.ended>=? AND u.ended<? AND (?='' OR u.provider=?)"
	if err = tx.QueryRowContext(ctx, "SELECT count(DISTINCT thread_id) FROM usage_turn u WHERE "+period, args...).Scan(&out.Chats); err != nil {
		return out, err
	}
	rows, err = tx.QueryContext(ctx, `SELECT h.id,h.title,h.workspace_id,coalesce(nullif(w.display_name,''),h.repo),
 CASE WHEN count(DISTINCT u.model)>1 THEN 'Multiple models' ELSE min(u.model) END,
 sum(input+output),count(*),sum(CASE WHEN source='provider' THEN cost ELSE 0 END),
 sum(CASE WHEN source='pricing' THEN cost ELSE 0 END),sum(source='provider'),sum(source='pricing')
 FROM usage_turn u JOIN threads h ON h.id=u.thread_id LEFT JOIN workspaces w ON w.id=h.workspace_id WHERE `+period+`
 GROUP BY h.id ORDER BY max(u.ended) DESC,h.id LIMIT 30`, args...)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var r UsageSession
		if err = rows.Scan(&r.ID, &r.Title, &r.WorkspaceID, &r.Workspace, &r.Model, &r.Tokens, &r.Turns, &r.Reported, &r.Inferred, &r.ReportedTurns, &r.InferredTurns); err != nil {
			rows.Close()
			return out, err
		}
		out.Sessions = append(out.Sessions, r)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return out, err
	}
	if err = rows.Close(); err != nil {
		return out, err
	}
	return out, tx.Commit()
}
