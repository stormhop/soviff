package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

const usageSchema = `
CREATE INDEX IF NOT EXISTS idx_turns_ended ON turns(ended_at);
CREATE TABLE usage_turn (
 id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, ended TEXT NOT NULL, provider TEXT NOT NULL,
 model TEXT NOT NULL, project_id TEXT NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL,
 cached INTEGER NOT NULL, cost REAL, long_input INTEGER NOT NULL DEFAULT 0, long_output INTEGER NOT NULL DEFAULT 0,
 long_cached INTEGER NOT NULL DEFAULT 0, fast INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX usage_turn_period ON usage_turn(ended,provider);
CREATE TABLE usage_windows (account_key TEXT NOT NULL, minutes INTEGER NOT NULL, reset INTEGER NOT NULL,
 used REAL NOT NULL, observed TEXT NOT NULL, PRIMARY KEY(account_key,minutes,reset));
CREATE INDEX usage_windows_observed ON usage_windows(account_key,observed);
`

const usageUpgrade = `
DROP TRIGGER IF EXISTS usage_turn_daily;
DROP TABLE IF EXISTS usage_daily;
UPDATE usage_turn SET cost=NULL WHERE source!='provider';
ALTER TABLE usage_turn DROP COLUMN source;
ALTER TABLE usage_turn ADD COLUMN long_input INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage_turn ADD COLUMN long_output INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage_turn ADD COLUMN long_cached INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage_turn ADD COLUMN fast INTEGER NOT NULL DEFAULT 0;
UPDATE usage_turn SET long_input=input,long_output=output,long_cached=cached WHERE provider='codex' AND id IN(
 SELECT id FROM turns WHERE json_extract(usage_json,'$.contextTokens')>272000);
UPDATE usage_turn SET fast=1 WHERE provider='codex' AND thread_id IN(
 SELECT id FROM threads WHERE json_extract(settings_json,'$.serviceTier') IN ('priority','fast'));
`

func initUsageStats(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(usageAgentSchema); err != nil {
		return err
	}
	var exists, outdated bool
	if err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='usage_turn'),
 EXISTS(SELECT 1 FROM pragma_table_info('usage_turn') WHERE name='source')`).Scan(&exists, &outdated); err != nil {
		return err
	}
	if outdated {
		if _, err = tx.Exec(usageUpgrade); err != nil {
			return err
		}
	}
	if exists {
		return tx.Commit()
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
	var fast bool
	err := tx.QueryRow(`SELECT t.thread_id,t.ended_at,t.turn_index,h.provider,h.model,coalesce(w.project_id,nullif(h.repo,''),''),t.usage_json,
 h.provider='codex' AND coalesce(json_extract(h.settings_json,'$.serviceTier'),'') IN ('priority','fast')
 FROM turns t JOIN threads h ON h.id=t.thread_id LEFT JOIN workspaces w ON w.id=h.workspace_id WHERE t.id=?`, id).
		Scan(&thread, &ended, &index, &provider, &name, &project, &raw, &fast)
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
		if u.LongInput == 0 && u.ContextTokens > model.LongContextTokens {
			u.LongInput, u.LongOutput, u.LongCached = u.InputTokens, u.OutputTokens, u.CachedTokens
		}
		u.LongInput = min(u.LongInput, u.InputTokens)
		u.LongOutput = min(u.LongOutput, u.OutputTokens)
		u.LongCached = min(u.LongCached, u.CachedTokens)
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
	var cost *float64
	if u.CostKnown || u.CostUSD > 0 {
		cost = &u.CostUSD
	}
	_, err = tx.Exec(`INSERT INTO usage_turn(id,thread_id,ended,provider,model,project_id,input,output,cached,cost,long_input,long_output,long_cached,fast)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`, id, thread, ended, provider, name, project,
		u.InputTokens, u.OutputTokens, u.CachedTokens, cost, u.LongInput, u.LongOutput, u.LongCached, fast)
	return err
}

type UsageTotals struct {
	Input      int64   `json:"input"`
	Cached     int64   `json:"cached"`
	Output     int64   `json:"output"`
	Turns      int     `json:"turns"`
	Unpriced   int     `json:"unpriced"`
	Cost       float64 `json:"cost"`
	InputCost  float64 `json:"inputCost"`
	CachedCost float64 `json:"cachedCost"`
	OutputCost float64 `json:"outputCost"`
	Savings    float64 `json:"savings"`
}

func (t *UsageTotals) add(n UsageTotals) {
	t.Input += n.Input
	t.Cached += n.Cached
	t.Output += n.Output
	t.Turns += n.Turns
	t.Unpriced += n.Unpriced
	t.Cost += n.Cost
	t.InputCost += n.InputCost
	t.CachedCost += n.CachedCost
	t.OutputCost += n.OutputCost
	t.Savings += n.Savings
}

type UsageKey struct {
	Period   string `json:"period"`
	Provider string `json:"provider"`
	Model    string `json:"model"`
	Project  string `json:"project"`
}

type UsageBucket struct {
	UsageKey
	UsageTotals
}

type UsageSession struct {
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	Workspace string   `json:"workspace"`
	Provider  string   `json:"provider"`
	Models    []string `json:"models"`
	UsageTotals
}

type UsageStats struct {
	Periods       []string       `json:"periods"`
	Chats         int            `json:"chats"`
	ProviderChats map[string]int `json:"providerChats"`
	Buckets       []UsageBucket  `json:"buckets"`
	Sessions      []UsageSession `json:"sessions"`
	Start         string         `json:"-"`
}

func priceTurn(tokens usage.Tokens, reported *float64, rate usage.Rate, known bool) UsageTotals {
	cached := min(tokens.Cached, tokens.Input)
	out := UsageTotals{Input: tokens.Input - cached, Cached: cached, Output: tokens.Output, Turns: 1}
	price := rate.Price(tokens)
	total := price.Total()
	switch {
	case reported != nil:
		out.Cost = *reported
		if total > 0 {
			scale := *reported / total
			out.InputCost, out.CachedCost, out.OutputCost = price.Input*scale, price.Cached*scale, price.Output*scale
		}
	case known:
		out.Cost, out.InputCost, out.CachedCost, out.OutputCost = total, price.Input, price.Cached, price.Output
	case tokens.Input+tokens.Output > 0:
		out.Unpriced = 1
	}
	out.Savings = price.Savings
	return out
}

func usagePeriods(days int, now time.Time) ([]string, time.Time, func(time.Time) string) {
	if days == 1 {
		key := func(at time.Time) string { return at.UTC().Truncate(time.Hour).Format(time.RFC3339) }
		start := now.UTC().Truncate(time.Hour).Add(-23 * time.Hour)
		periods := make([]string, 24)
		for i := range periods {
			periods[i] = key(start.Add(time.Duration(i) * time.Hour))
		}
		return periods, start, key
	}
	key := func(at time.Time) string { return at.In(now.Location()).Format(time.DateOnly) }
	year, month, day := now.Date()
	periods := make([]string, days)
	for i := range periods {
		periods[i] = time.Date(year, month, day+1-days+i, 12, 0, 0, 0, now.Location()).Format(time.DateOnly)
	}
	return periods, time.Date(year, month, day+1-days, 0, 0, 0, 0, now.Location()), key
}

func (s *Store) UsageStats(ctx context.Context, days int, provider string, now time.Time, find func(string) (usage.Rate, bool)) (UsageStats, error) {
	out := UsageStats{ProviderChats: map[string]int{}, Buckets: []UsageBucket{}, Sessions: []UsageSession{}}
	if days != 1 && days != 7 && days != 30 && days != 90 {
		return out, errors.New("Invalid usage period")
	}
	periods, start, period := usagePeriods(days, now)
	out.Periods, out.Start = periods, start.UTC().Format(time.RFC3339)
	rows, err := s.db.QueryContext(ctx, `SELECT u.thread_id,u.ended,u.provider,u.model,
 CASE WHEN EXISTS(SELECT 1 FROM projects other WHERE other.display_name=p.display_name AND other.id!=p.id) THEN p.path ELSE coalesce(nullif(p.display_name,''),u.project_id) END,
 u.input,u.cached,u.output,u.long_input,u.long_cached,u.long_output,u.fast,u.cost,
 u.agent,h.id IS NOT NULL,coalesce(h.title,''),coalesce(nullif(w.display_name,''),h.repo,'')
 FROM (SELECT id,thread_id,ended,provider,model,project_id,input,cached,output,long_input,long_cached,long_output,fast,cost,0 agent FROM usage_turn
 UNION ALL SELECT agent_id||turn_id,thread_id,ended,provider,model,project_id,input,cached,output,long_input,long_cached,long_output,fast,NULL,1 FROM usage_agent) u
 LEFT JOIN projects p ON p.id=u.project_id OR p.path=u.project_id
 LEFT JOIN threads h ON h.id=u.thread_id LEFT JOIN workspaces w ON w.id=h.workspace_id
 WHERE u.ended>=? AND u.ended<=? AND (?='' OR u.provider=?) ORDER BY u.ended DESC,u.id`,
		out.Start, now.UTC().Format(time.RFC3339Nano), provider, provider)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	buckets := map[UsageKey]int{}
	sessions := map[string]int{}
	chats := map[[2]string]bool{}
	for rows.Next() {
		var thread, ended, title, workspace string
		var key UsageKey
		var tokens usage.Tokens
		var reported *float64
		var agent, exists bool
		if err = rows.Scan(&thread, &ended, &key.Provider, &key.Model, &key.Project, &tokens.Input, &tokens.Cached, &tokens.Output,
			&tokens.LongInput, &tokens.LongCached, &tokens.LongOutput, &tokens.Fast, &reported, &agent, &exists, &title, &workspace); err != nil {
			return out, err
		}
		key.Period = period(parseTime(ended))
		rate, known := find(key.Model)
		totals := priceTurn(tokens, reported, rate, known)
		if agent {
			totals.Turns = 0
		}
		at, ok := buckets[key]
		if !ok {
			at = len(out.Buckets)
			buckets[key] = at
			out.Buckets = append(out.Buckets, UsageBucket{UsageKey: key})
		}
		out.Buckets[at].add(totals)
		if !chats[[2]string{"", thread}] {
			chats[[2]string{"", thread}] = true
			out.Chats++
		}
		if !chats[[2]string{key.Provider, thread}] {
			chats[[2]string{key.Provider, thread}] = true
			out.ProviderChats[key.Provider]++
		}
		if !exists {
			continue
		}
		at, ok = sessions[thread]
		if !ok {
			at = len(out.Sessions)
			sessions[thread] = at
			out.Sessions = append(out.Sessions, UsageSession{ID: thread, Title: title, Workspace: workspace, Provider: key.Provider, Models: []string{}})
		}
		session := &out.Sessions[at]
		session.add(totals)
		if key.Model != "" && !slices.Contains(session.Models, key.Model) {
			session.Models = append(session.Models, key.Model)
		}
	}
	return out, rows.Err()
}
