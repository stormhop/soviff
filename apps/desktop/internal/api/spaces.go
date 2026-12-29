package api

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"maps"
	"slices"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func (h *Harness) callerProject(caller string) (model.Project, error) {
	snap, err := h.GetThread(caller)
	if err != nil {
		return model.Project{}, err
	}
	workspace, err := h.db.Workspace(snap.Thread.WorkspaceID)
	if err != nil {
		return model.Project{}, err
	}
	return h.db.Project(workspace.ProjectID)
}

func agentNotConnected(service string) error {
	return orchestration.Fail("not_connected", service+" is not connected to the space of this project. The user can connect it in Settings → Spaces")
}

func agentSpace(settings AppSettings, project model.Project, service string, change bool) (model.Space, error) {
	space := settings.Space(project.SpaceID)
	if space.Accounts[service] == "" {
		return space, agentNotConnected(service)
	}
	if change && !space.AgentWrites[service] {
		return space, orchestration.Fail("disabled", "Agents cannot change "+service+" in this space. The user can allow it in Settings → Spaces")
	}
	return space, nil
}

func (a *API) spaceCleanup(before, after []model.Space) (store.SpaceCleanup, error) {
	cleanup := store.SpaceCleanup{Templates: map[string]string{}, Projects: map[string]string{}, Reviews: map[string][]string{}}
	changed := map[string][]string{}
	for _, space := range after {
		at := slices.IndexFunc(before, func(old model.Space) bool { return old.ID == space.ID })
		if at < 0 {
			continue
		}
		for _, service := range spaceServices {
			if before[at].Accounts[service] != space.Accounts[service] || !before[at].MutedEvents[service] && space.MutedEvents[service] {
				cleanup.Events = append(cleanup.Events, store.SpaceService{SpaceID: space.ID, Service: service})
			}
		}
		for _, service := range []string{"GitHub", "GitLab"} {
			if before[at].Accounts[service] != space.Accounts[service] {
				changed[space.ID] = append(changed[space.ID], service)
			}
		}
	}
	removed := false
	for _, old := range before {
		if slices.ContainsFunc(after, func(space model.Space) bool { return space.ID == old.ID }) {
			continue
		}
		removed = true
		for _, service := range spaceServices {
			cleanup.Events = append(cleanup.Events, store.SpaceService{SpaceID: old.ID, Service: service})
		}
		cleanup.Templates[old.ID] = after[0].ID
	}
	if len(changed) == 0 && !removed {
		return cleanup, nil
	}
	projects, err := a.Harness.DB().Projects()
	if err != nil {
		return cleanup, err
	}
	for _, project := range projects {
		services := changed[project.SpaceID]
		if removed && !slices.ContainsFunc(after, func(space model.Space) bool { return space.ID == project.SpaceID }) {
			cleanup.Projects[project.ID] = after[0].ID
			services = []string{"GitHub", "GitLab"}
		}
		if len(services) > 0 {
			cleanup.Reviews[project.ID] = services
		}
	}
	return cleanup, nil
}

func (a *API) changeSpaces(change func([]model.Space) []model.Space) error {
	_, err := a.updateSettings(func(settings AppSettings) (json.RawMessage, error) {
		return json.Marshal(map[string]any{"spaces": change(settings.Spaces)})
	})
	return err
}

func (a *API) SetSpaces(patch json.RawMessage, expected []model.Space) (AppSettings, error) {
	return a.updateSettings(func(settings AppSettings) (json.RawMessage, error) {
		current, err := json.Marshal(settings.Spaces)
		if err != nil {
			return nil, err
		}
		base, err := json.Marshal(expected)
		if err != nil {
			return nil, err
		}
		if !bytes.Equal(current, base) {
			return nil, withErrorCode("spaces_changed", errors.New("Spaces changed. Try again."))
		}
		return patch, nil
	})
}

func withoutAccount(space model.Space, service string) model.Space {
	space.Accounts, space.PausedAccounts, space.AgentWrites = maps.Clone(space.Accounts), maps.Clone(space.PausedAccounts), maps.Clone(space.AgentWrites)
	delete(space.Accounts, service)
	delete(space.PausedAccounts, service)
	delete(space.AgentWrites, service)
	return space
}

func usesAccount(space model.Space, service, id string) bool {
	return space.Accounts[service] == id || space.PausedAccounts[service] == id
}

func (a *API) detachAccount(service, id string) error {
	return a.changeSpaces(func(spaces []model.Space) []model.Space {
		for i, space := range spaces {
			if usesAccount(space, service, id) {
				spaces[i] = withoutAccount(space, service)
			}
		}
		return spaces
	})
}

func (a *API) disconnectSpace(ctx context.Context, r Request) (any, error) {
	settings, err := a.GetSettings()
	if err != nil {
		return nil, err
	}
	space := settings.Space(r.SpaceID)
	id := cmp.Or(space.Accounts[r.Provider], space.PausedAccounts[r.Provider])
	if id == "" {
		return nil, notConnected(r.Provider)
	}
	used := slices.ContainsFunc(settings.Spaces, func(space model.Space) bool {
		return space.ID != r.SpaceID && usesAccount(space, r.Provider, id)
	})
	if used || id == cliAccount {
		return map[string]bool{"removed": false}, a.changeSpaces(func(spaces []model.Space) []model.Space {
			for i, space := range spaces {
				if space.ID == r.SpaceID {
					spaces[i] = withoutAccount(space, r.Provider)
				}
			}
			return spaces
		})
	}
	if r.Provider == "Jira" {
		_, err = a.integrationsRoute(ctx, "integrations/jira/disconnect", Request{ID: id})
	} else {
		_, err = a.hostedAccountsRoute(ctx, Request{Provider: r.Provider, Action: "remove", ID: id})
	}
	return map[string]bool{"removed": err == nil}, err
}

func (a *API) placeProject(p model.Project) (model.Project, error) {
	if p.SpaceID != "" {
		return p, nil
	}
	settings, err := a.GetSettings()
	if err != nil {
		return p, err
	}
	return a.Harness.DB().UpdateProject(p.ID, func(p *model.Project) error { p.SpaceID = settings.Spaces[0].ID; return nil })
}

func (a *API) projectHosts(spaceID string) (map[string]string, error) {
	projects, err := a.Harness.DB().Projects()
	if err != nil {
		return nil, err
	}
	hosts := map[string]string{}
	for _, p := range projects {
		if p.SpaceID != spaceID || p.HiddenAt != nil {
			continue
		}
		if host, path := remoteRepository(p.Path); path != "" {
			hosts[p.ID] = host
		}
	}
	return hosts, nil
}
