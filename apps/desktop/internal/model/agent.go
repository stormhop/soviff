package model

type Provider struct {
	Args         []string             `json:"args,omitempty"`
	LoginArgs    []string             `json:"loginArgs,omitempty"`
	ID           string               `json:"id"`
	Name         string               `json:"name"`
	Kind         string               `json:"kind"`
	Binary       string               `json:"binary"`
	Model        string               `json:"model"`
	BaseURL      string               `json:"baseURL"`
	KeyEnv       string               `json:"keyEnv"`
	Scenario     string               `json:"scenario,omitempty"`
	Ready        bool                 `json:"ready"`
	HasKey       bool                 `json:"hasKey"`
	Capabilities ProviderCapabilities `json:"capabilities"`
}

type AgentRequest struct {
	Cwd       string            `json:"cwd,omitempty"`
	Provider  string            `json:"provider"`
	Providers []Provider        `json:"providers"`
	Keys      map[string]string `json:"keys"`
}
