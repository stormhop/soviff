package store

import (
	"context"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const usageAgentSchema = `CREATE TABLE IF NOT EXISTS usage_agent (
 agent_id TEXT NOT NULL, turn_id TEXT NOT NULL, thread_id TEXT NOT NULL, ended TEXT NOT NULL, provider TEXT NOT NULL,
 model TEXT NOT NULL, project_id TEXT NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL, cached INTEGER NOT NULL,
 long_input INTEGER NOT NULL, long_output INTEGER NOT NULL, long_cached INTEGER NOT NULL, fast INTEGER NOT NULL,
 PRIMARY KEY(agent_id,turn_id));
CREATE INDEX IF NOT EXISTS usage_agent_period ON usage_agent(ended,provider);`

func (s *Store) RecordAgentUsage(thread string, a model.AgentUsage) error {
	u := a.Usage
	_, err := s.db.Exec(`INSERT INTO usage_agent
 SELECT ?,?,h.id,?,'codex',?,coalesce(w.project_id,nullif(h.repo,''),''),?,?,?,?,?,?,
 coalesce(?,coalesce(json_extract(h.settings_json,'$.serviceTier'),'') IN ('priority','fast'))
 FROM threads h LEFT JOIN workspaces w ON w.id=h.workspace_id WHERE h.id=?
 ON CONFLICT(agent_id,turn_id) DO UPDATE SET ended=excluded.ended,model=coalesce(nullif(excluded.model,''),model),
 input=excluded.input,output=excluded.output,cached=excluded.cached,long_input=excluded.long_input,
 long_output=excluded.long_output,long_cached=excluded.long_cached,fast=excluded.fast
 WHERE excluded.input+excluded.output>=input+output`,
		a.AgentID, a.TurnID, formatTime(a.At), a.Model, u.InputTokens, u.OutputTokens, u.CachedTokens,
		u.LongInput, u.LongOutput, u.LongCached, a.Fast, thread)
	return err
}

func (s *Store) AgentsWithoutUsage(ctx context.Context) (map[string]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT agent,thread_id FROM (
 SELECT json_extract(payload_json,'$.taskId') agent,thread_id,min(rowid) FROM items
 WHERE kind='subagent' AND json_extract(payload_json,'$.tool') IN ('subAgentActivity','spawnAgent') GROUP BY agent)
 WHERE coalesce(agent,'')!='' AND NOT EXISTS(SELECT 1 FROM usage_agent u WHERE u.agent_id=agent)`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	agents := map[string]string{}
	for rows.Next() {
		var agent, thread string
		if err = rows.Scan(&agent, &thread); err != nil {
			return nil, err
		}
		agents[agent] = thread
	}
	return agents, rows.Err()
}
