package provider

import (
	"encoding/json"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func (s *codexAppSession) agentUsageLocked(threadID string) *codexAgentUsage {
	if s.agentUsage == nil {
		s.agentUsage = map[string]*codexAgentUsage{}
	}
	usage := s.agentUsage[threadID]
	if usage == nil {
		usage = &codexAgentUsage{AgentUsage: model.AgentUsage{AgentID: threadID}}
		s.agentUsage[threadID] = usage
	}
	return usage
}

func (s *codexAppSession) setAgentModel(threadID, name string) {
	if threadID == "" || name == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.agentUsageLocked(threadID).Model = name
}

func (s *codexAppSession) recordAgentUsage(threadID string, params json.RawMessage) {
	sink, ok := s.sink.(AgentUsageSink)
	if !ok {
		return
	}
	var p struct {
		TurnID     string `json:"turnId"`
		TokenUsage struct {
			Total struct {
				TotalTokens int `json:"totalTokens"`
			} `json:"total"`
			Last struct {
				Input  int `json:"inputTokens"`
				Cached int `json:"cachedInputTokens"`
				Output int `json:"outputTokens"`
			} `json:"last"`
		} `json:"tokenUsage"`
	}
	if json.Unmarshal(params, &p) != nil || p.TurnID == "" {
		return
	}
	s.mu.Lock()
	usage := s.agentUsageLocked(threadID)
	last := p.TokenUsage.Last
	if p.TokenUsage.Total.TotalTokens == usage.total || last.Input+last.Output == 0 {
		s.mu.Unlock()
		return
	}
	usage.total = p.TokenUsage.Total.TotalTokens
	if usage.TurnID != p.TurnID {
		usage.TurnID, usage.Usage = p.TurnID, model.Usage{}
	}
	usage.Usage.AddRequest(last.Input, last.Cached, last.Output)
	usage.At = time.Now().UTC()
	update := usage.AgentUsage
	s.mu.Unlock()
	sink.AgentUsageUpdated(update)
}
