package model

import "encoding/json"

type Provider struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	Binary  string `json:"binary"`
	Model   string `json:"model"`
	BaseURL string `json:"baseURL"`
	KeyEnv  string `json:"keyEnv"`
	Ready   bool   `json:"ready"`
	HasKey  bool   `json:"hasKey"`
}

type AgentEvent struct {
	Role         string `json:"role"`
	Text         string `json:"text"`
	Time         string `json:"time"`
	Path         string `json:"path,omitempty"`
	ProviderName string `json:"providerName,omitempty"`
}

type AgentSession struct {
	ID             string            `json:"id"`
	Repo           string            `json:"repo"`
	WorktreePath   string            `json:"worktreePath,omitempty"`
	WorktreeBranch string            `json:"worktreeBranch,omitempty"`
	BaseCommit     string            `json:"baseCommit,omitempty"`
	Provider       string            `json:"provider"`
	Model          string            `json:"model"`
	Title          string            `json:"title"`
	Status         string            `json:"status"`
	Updated        string            `json:"updated"`
	Events         []AgentEvent      `json:"events"`
	RemoteID       string            `json:"remoteID,omitempty"`
	Messages       []json.RawMessage `json:"messages,omitempty"`
}

type AgentRequest struct {
	Repo      string            `json:"repo"`
	ID        string            `json:"id"`
	Isolated  bool              `json:"isolated"`
	Provider  string            `json:"provider"`
	Model     *string           `json:"model,omitempty"`
	Prompt    string            `json:"prompt"`
	Providers []Provider        `json:"providers"`
	Keys      map[string]string `json:"keys"`
}
