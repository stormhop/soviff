package model

import "time"

type AgentUsage struct {
	AgentID string    `json:"-"`
	TurnID  string    `json:"-"`
	Model   string    `json:"-"`
	Fast    *bool     `json:"-"`
	At      time.Time `json:"-"`
	Usage   Usage     `json:"-"`
}
