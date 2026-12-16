package api

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const teamCatalogTTL = 30 * time.Second

type teamModelCatalog struct {
	providerID string
	checkedAt  time.Time
	catalog    ProviderCheck
}

func (h *Harness) teamCatalogKey(profile Provider, workspace string) string {
	if h.db == nil || profile.Kind == "fake" {
		return ""
	}
	kind := profile.Kind
	var auth AntigravityChatAuthConfig
	if isAntigravity(profile) {
		kind = "antigravity"
		var err error
		auth, err = h.readAntigravityChatAuth()
		if err != nil {
			return ""
		}
	}
	accounts, err := h.accountCatalog()
	if err != nil {
		return ""
	}
	account := kind + ":" + accounts.Active[kind]
	version, _ := h.accountSignInVersions.Load(account)
	binary, err := h.agentExecutable(profile)
	if err != nil {
		return ""
	}
	info, err := os.Stat(binary)
	if err != nil {
		return ""
	}
	data, err := json.Marshal([]any{profile.ID, kind, binary, info.Size(), info.ModTime(), profile.Args, profile.ExtraArgs, profile.Env, workspace, auth, account, version})
	if err != nil {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func (h *Harness) teamCatalog(key string) (ProviderCheck, bool) {
	h.teamCatalogMu.Lock()
	defer h.teamCatalogMu.Unlock()
	entry, ok := h.teamCatalogs[key]
	if !ok {
		return ProviderCheck{}, false
	}
	if time.Since(entry.checkedAt) >= teamCatalogTTL {
		delete(h.teamCatalogs, key)
		return ProviderCheck{}, false
	}
	return cloneTeamCatalog(entry.catalog), true
}

func (h *Harness) saveTeamCatalog(key, providerID string, catalog ProviderCheck) {
	if key == "" {
		return
	}
	h.teamCatalogMu.Lock()
	defer h.teamCatalogMu.Unlock()
	if !catalog.OK || catalog.CachedModels || catalog.SignInRequired || catalog.PartialModels || len(catalog.Models) == 0 {
		delete(h.teamCatalogs, key)
		return
	}
	if h.teamCatalogs == nil {
		h.teamCatalogs = map[string]teamModelCatalog{}
	}
	now := time.Now()
	for id, entry := range h.teamCatalogs {
		if now.Sub(entry.checkedAt) >= teamCatalogTTL {
			delete(h.teamCatalogs, id)
		}
	}
	if len(h.teamCatalogs) >= 64 {
		clear(h.teamCatalogs)
	}
	h.teamCatalogs[key] = teamModelCatalog{providerID: providerID, checkedAt: now, catalog: cloneTeamCatalog(catalog)}
}

func (h *Harness) discardTeamCatalog(providerID string) {
	h.teamCatalogMu.Lock()
	defer h.teamCatalogMu.Unlock()
	for key, entry := range h.teamCatalogs {
		if entry.providerID == providerID {
			delete(h.teamCatalogs, key)
		}
	}
}

func cloneTeamCatalog(catalog ProviderCheck) ProviderCheck {
	copy := catalog
	copy.Models = slices.Clone(catalog.Models)
	copy.EffortByModel = make(map[string][]string, len(catalog.EffortByModel))
	for model, efforts := range catalog.EffortByModel {
		copy.EffortByModel[model] = slices.Clone(efforts)
	}
	copy.ModelOptions = make(map[string]modelOptions, len(catalog.ModelOptions))
	for model, options := range catalog.ModelOptions {
		options.SupportedReasoningEfforts = slices.Clone(options.SupportedReasoningEfforts)
		options.ServiceTiers = slices.Clone(options.ServiceTiers)
		copy.ModelOptions[model] = options
	}
	return copy
}

func (h *Harness) checkedTeamCatalog(ctx context.Context, p Provider, workspace string, roles []model.TeamRole) (ProviderCheck, error) {
	if p.Kind == "fake" {
		return ProviderCheck{}, nil
	}
	profile, err := h.withProfileEnvironment(p, "")
	if err != nil {
		return ProviderCheck{}, err
	}
	key := h.teamCatalogKey(profile, workspace)
	cached, ok := h.teamCatalog(key)
	if ok {
		for _, role := range roles {
			if validateTeamCatalog("", p, role, cached, nil) != nil {
				ok = false
				break
			}
		}
	}
	if p.Kind == "codex" || p.Kind == "claude" || p.Kind == "acp" && ok {
		status, err := h.CheckProvider(ctx, AgentRequest{Providers: []Provider{p}})
		if err != nil || !status.OK || status.SignInRequired {
			h.discardTeamCatalog(p.ID)
			if err != nil {
				return ProviderCheck{}, err
			}
			return ProviderCheck{}, errors.New(status.Detail)
		}
	}
	if ok {
		return cached, nil
	}
	catalog, err := h.discoverModels(ctx, profile, workspace)
	if err == nil && catalog.PartialModels && !catalog.SignInRequired && ctx.Err() == nil {
		catalog, err = h.discoverModels(ctx, profile, workspace)
	}
	if err != nil || ctx.Err() != nil {
		h.saveTeamCatalog(key, p.ID, ProviderCheck{})
		if err != nil {
			return ProviderCheck{}, err
		}
		return ProviderCheck{}, ctx.Err()
	}
	h.saveTeamCatalog(key, p.ID, catalog)
	return catalog, nil
}
