package remote

import (
	"context"
	"net/http"
	"slices"
	"strings"
)

type ModelChoice struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Efforts []string `json:"efforts,omitempty"`
	Effort  string   `json:"effort,omitempty"`
}

type Catalog struct {
	Loading bool          `json:"loading,omitempty"`
	Failed  bool          `json:"failed,omitempty"`
	Model   string        `json:"model,omitempty"`
	Effort  string        `json:"effort,omitempty"`
	Modes   []string      `json:"modes"`
	Models  []ModelChoice `json:"models"`
}

func (c Catalog) Allows(model, effort string) bool {
	if model == "" {
		return effort == ""
	}
	i := slices.IndexFunc(c.Models, func(m ModelChoice) bool { return m.ID == model })
	return i >= 0 && (effort == "" || slices.Contains(c.Models[i].Efforts, effort))
}

type Catalogs interface {
	RemoteModels(context.Context, string, string) (Catalog, error)
}

func (s *session) models(r *http.Request) (Catalog, int) {
	source, ok := s.agents.(Catalogs)
	if !ok || !s.can(ControlAgent) {
		return Catalog{}, http.StatusForbidden
	}
	agent := strings.TrimSpace(r.URL.Query().Get("agent"))
	if agent == "" {
		return Catalog{}, http.StatusBadRequest
	}
	result, err := source.RemoteModels(s.ctx, s.Project, agent)
	if err != nil {
		return Catalog{}, http.StatusServiceUnavailable
	}
	if !s.Modes {
		result.Modes = slices.DeleteFunc(slices.Clone(result.Modes), func(mode string) bool { return mode != "ask" })
	}
	return result, http.StatusOK
}
