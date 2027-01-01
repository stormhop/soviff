package api

import (
	"context"
	"slices"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/remote"
)

const (
	remoteModelsWait = 6 * time.Second
	remoteModelsTTL  = 5 * time.Minute
	remoteModelsFail = 5 * time.Second
)

type remoteCatalogEntry struct {
	done    chan struct{}
	expires time.Time
	catalog remote.Catalog
}

type remoteCatalogs struct {
	mu      sync.Mutex
	entries map[string]*remoteCatalogEntry
}

func remoteModes(p Provider) []string {
	if len(p.Capabilities.Modes) > 0 {
		return slices.Clone(p.Capabilities.Modes)
	}
	switch p.Kind {
	case "codex":
		return []string{"ask", "auto", "full-access", "own"}
	case "claude":
		return []string{"ask", "accept-edits", "full-access", "own"}
	case "fake":
		return []string{"ask", "accept-edits", "auto", "full-access", "own"}
	default:
		return []string{"ask", "auto"}
	}
}

func remoteCatalog(p Provider, check ProviderCheck) remote.Catalog {
	result := remote.Catalog{Model: p.Model, Effort: p.Effort, Modes: remoteModes(p), Models: []remote.ModelChoice{}}
	ids := slices.Clone(check.Models)
	if p.Model != "" && !slices.Contains(ids, p.Model) {
		ids = append([]string{p.Model}, ids...)
	}
	for _, id := range ids {
		if id == "" || slices.ContainsFunc(result.Models, func(m remote.ModelChoice) bool { return m.ID == id }) {
			continue
		}
		option := check.ModelOptions[id]
		choice := remote.ModelChoice{ID: id, Name: option.DisplayName, Efforts: slices.Clone(check.EffortByModel[id])}
		for _, effort := range option.SupportedReasoningEfforts {
			if !slices.Contains(choice.Efforts, effort.Effort) {
				choice.Efforts = append(choice.Efforts, effort.Effort)
			}
		}
		if slices.Contains(choice.Efforts, option.DefaultReasoningEffort) {
			choice.Effort = option.DefaultReasoningEffort
		}
		if choice.Name == "" {
			choice.Name = id
		}
		result.Models = append(result.Models, choice)
	}
	if result.Model == "" {
		result.Model = check.DefaultModel
	}
	if !result.Allows(result.Model, "") {
		result.Model = ""
	}
	return result
}

func (h *Harness) RemoteModels(ctx context.Context, project, id string) (remote.Catalog, error) {
	providers, err := h.RemoteProviders(project)
	if err != nil {
		return remote.Catalog{}, err
	}
	i := slices.IndexFunc(providers, func(p Provider) bool { return p.ID == id })
	if i < 0 {
		return remote.Catalog{}, errRemoteChanged
	}
	p := providers[i]
	c := &h.remoteCatalogs
	c.mu.Lock()
	if c.entries == nil {
		c.entries = map[string]*remoteCatalogEntry{}
	}
	entry := c.entries[id]
	if entry != nil {
		select {
		case <-entry.done:
			if time.Now().After(entry.expires) {
				entry = nil
			}
		default:
		}
	}
	if entry == nil {
		entry = &remoteCatalogEntry{done: make(chan struct{})}
		c.entries[id] = entry
		go func() {
			defer close(entry.done)
			load, cancel := context.WithTimeout(context.Background(), time.Minute)
			defer cancel()
			check, err := h.Models(load, AgentRequest{Providers: []Provider{{ID: id}}})
			entry.catalog, entry.expires = remoteCatalog(p, check), time.Now().Add(remoteModelsTTL)
			if err != nil || len(check.Models) == 0 {
				entry.catalog.Failed = true
				entry.expires = time.Now().Add(remoteModelsFail)
			}
		}()
	}
	c.mu.Unlock()
	timer := time.NewTimer(remoteModelsWait)
	defer timer.Stop()
	select {
	case <-entry.done:
		return entry.catalog, nil
	case <-timer.C:
		return remote.Catalog{Loading: true, Modes: remoteModes(p), Models: []remote.ModelChoice{}}, nil
	case <-ctx.Done():
		return remote.Catalog{}, ctx.Err()
	}
}

func (h *Harness) remoteModelAllowed(id, model, effort string) bool {
	h.remoteCatalogs.mu.Lock()
	entry := h.remoteCatalogs.entries[id]
	h.remoteCatalogs.mu.Unlock()
	if entry == nil {
		return false
	}
	select {
	case <-entry.done:
		return entry.catalog.Allows(model, effort)
	default:
		return false
	}
}
