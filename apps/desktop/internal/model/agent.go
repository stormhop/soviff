package model

type Provider struct {
	ExtraArgs    []string             `json:"extraArgs"`
	Env          map[string]string    `json:"env,omitempty"`
	Effort       string               `json:"effort"`
	ImportDir    string               `json:"importDir,omitempty"`
	Args         []string             `json:"args,omitempty"`
	LoginArgs    []string             `json:"loginArgs,omitempty"`
	ID           string               `json:"id"`
	Name         string               `json:"name"`
	Kind         string               `json:"kind"`
	Binary       string               `json:"binary"`
	Model        string               `json:"model"`
	Scenario     string               `json:"scenario,omitempty"`
	Ready        bool                 `json:"ready"`
	Capabilities ProviderCapabilities `json:"capabilities"`
}

type AgentRequest struct {
	ThreadID       string     `json:"threadId,omitempty"`
	Model          string     `json:"model,omitempty"`
	PermissionMode string     `json:"permissionMode,omitempty"`
	Cwd            string     `json:"cwd,omitempty"`
	Provider       string     `json:"provider"`
	Providers      []Provider `json:"providers"`
}
