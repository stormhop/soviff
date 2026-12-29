package api

import (
	"cmp"
	"context"
	"encoding/json"
	"maps"
	"slices"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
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

func (a *API) applySpaces(before, after []model.Space) error {
	changed := map[string][]string{}
	for _, space := range after {
		at := slices.IndexFunc(before, func(old model.Space) bool { return old.ID == space.ID })
		if at < 0 {
			continue
		}
		for _, service := range spaceServices {
			if before[at].Accounts[service] != space.Accounts[service] || !before[at].MutedEvents[service] && space.MutedEvents[service] {
				if err := a.Harness.DB().RemoveServiceEvents(space.ID, service); err != nil {
					return err
				}
			}
		}
		for _, service := range []string{"GitHub", "GitLab"} {
			if before[at].Accounts[service] != space.Accounts[service] {
				changed[space.ID] = append(changed[space.ID], service)
			}
		}
	}
	removed := slices.ContainsFunc(before, func(old model.Space) bool {
		return !slices.ContainsFunc(after, func(space model.Space) bool { return space.ID == old.ID })
	})
	if len(changed) == 0 && !removed {
		return nil
	}
	db := a.Harness.DB()
	for _, old := range before {
		if slices.ContainsFunc(after, func(space model.Space) bool { return space.ID == old.ID }) {
			continue
		}
		for _, service := range spaceServices {
			if err := db.RemoveServiceEvents(old.ID, service); err != nil {
				return err
			}
		}
		if err := db.MoveSpaceTemplates(old.ID, after[0].ID); err != nil {
			return err
		}
	}
	projects, err := db.Projects()
	if err != nil {
		return err
	}
	for _, project := range projects {
		if removed && !slices.ContainsFunc(after, func(space model.Space) bool { return space.ID == project.SpaceID }) {
			if _, err := db.UpdateProject(project.ID, func(p *model.Project) error { p.SpaceID = after[0].ID; return nil }); err != nil {
				return err
			}
			changed[project.SpaceID] = []string{"GitHub", "GitLab"}
		}
		if err := a.clearReviews(project.ID, changed[project.SpaceID]); err != nil {
			return err
		}
	}
	return nil
}

func (a *API) clearReviews(projectID string, services []string) error {
	if len(services) == 0 {
		return nil
	}
	db := a.Harness.DB()
	rows, err := db.Workspaces(projectID)
	if err != nil {
		return err
	}
	for _, w := range rows {
		if w.Review != nil && slices.Contains(services, w.Review.Provider) {
			if err := db.SetWorkspaceReview(w, nil, ""); err != nil {
				return err
			}
		}
	}
	return nil
}

func (a *API) changeSpaces(change func([]model.Space) []model.Space) error {
	settings, err := a.GetSettings()
	if err != nil {
		return err
	}
	raw, err := json.Marshal(map[string]any{"spaces": change(settings.Spaces)})
	if err != nil {
		return err
	}
	_, err = a.SetSettings(raw)
	return err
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
	if err := a.changeSpaces(func(spaces []model.Space) []model.Space {
		for i, space := range spaces {
			if space.ID == r.SpaceID {
				spaces[i] = withoutAccount(space, r.Provider)
			}
		}
		return spaces
	}); err != nil {
		return nil, err
	}
	used := slices.ContainsFunc(settings.Spaces, func(space model.Space) bool {
		return space.ID != r.SpaceID && usesAccount(space, r.Provider, id)
	})
	if used || id == cliAccount {
		return map[string]bool{"removed": false}, nil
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
