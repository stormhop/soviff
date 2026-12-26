package api

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"slices"

	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const (
	spacesAssigned = 1
	spacesShared   = 2
	spacesReady    = 3
)

func (a *API) MigrateSpaces(ctx context.Context) error {
	if a.Harness == nil || a.Harness.DB() == nil {
		return errors.New("Workspace store unavailable")
	}
	db := a.Harness.DB()
	raw, _, err := db.GetSetting(appSettingsKey)
	if err != nil {
		return err
	}
	var saved struct {
		Spaces            []model.Space
		SpacesVersion     int
		AgentJiraWrites   bool
		AgentGitHubWrites bool
		AgentGitLabWrites bool
	}
	if raw != "" {
		if err := json.Unmarshal([]byte(raw), &saved); err != nil {
			return err
		}
	}
	if saved.SpacesVersion >= spacesReady {
		return nil
	}
	settings, err := a.GetSettings()
	if err != nil {
		return err
	}
	projects, err := db.Projects()
	if err != nil {
		return err
	}
	if saved.SpacesVersion < spacesAssigned {
		loose := slices.ContainsFunc(projects, func(p model.Project) bool { return settings.Space(p.SpaceID).ID == "" })
		if len(saved.Spaces) > 0 {
			if loose && settings.Space(model.DefaultSpaceID).ID == "" {
				settings.Spaces = append(settings.Spaces, model.Space{ID: model.DefaultSpaceID, Color: "neutral", Icon: "layers"})
			}
		}
		writes := map[string]bool{"Jira": saved.AgentJiraWrites, "GitHub": saved.AgentGitHubWrites, "GitLab": saved.AgentGitLabWrites}
		maps.DeleteFunc(writes, func(_ string, allowed bool) bool { return !allowed })
		for i := range settings.Spaces {
			if len(writes) > 0 {
				settings.Spaces[i].AgentWrites = maps.Clone(writes)
			}
		}
		for i, p := range projects {
			if settings.Space(p.SpaceID).ID != "" {
				continue
			}
			if projects[i], err = db.UpdateProject(p.ID, func(p *model.Project) error { p.SpaceID = model.DefaultSpaceID; return nil }); err != nil {
				return err
			}
		}
		settings.SpacesVersion = spacesAssigned
		if err := a.saveMigratedSpaces(settings); err != nil {
			return err
		}
	}
	hosted, hosts, jiraSite, err := legacyActiveAccounts(ctx)
	if err != nil {
		return err
	}
	jiraProjects, err := db.JiraProjects()
	if err != nil {
		return err
	}
	remotes, jiraSpaces := map[string]map[string]bool{}, map[string]bool{}
	for _, p := range projects {
		if p.HiddenAt != nil {
			continue
		}
		if remotes[p.SpaceID] == nil {
			remotes[p.SpaceID] = map[string]bool{}
		}
		if host, _ := remoteRepository(p.Path); host != "" {
			remotes[p.SpaceID][host] = true
		}
		if len(jiraProjects[p.ID]) > 0 {
			jiraSpaces[p.SpaceID] = true
		}
	}
	if len(jiraSpaces) == 0 {
		jiraSpaces[settings.Spaces[0].ID] = true
	}
	chosen := saved.SpacesVersion < spacesShared
	previous := map[string]model.Space{}
	for _, space := range saved.Spaces {
		previous[space.ID] = space
	}
	for i, space := range settings.Spaces {
		accounts := maps.Clone(space.Accounts)
		if accounts == nil {
			accounts = map[string]string{}
		}
		maps.DeleteFunc(accounts, func(service, id string) bool { return service != "Jira" && hosts[id] == "" })
		fill := func(service, id string) {
			if accounts[service] == "" && id != "" {
				accounts[service] = id
			}
		}
		fill("Jira", jiraSite)
		fill("GitHub", hosted["GitHub"])
		fill("GitLab", hosted["GitLab"])
		for service, cli := range map[string][2]string{"GitHub": {"gh", "github.com"}, "GitLab": {"glab", gitlab.CLIHost()}} {
			if !remotes[space.ID][cli[1]] || accounts[service] != "" {
				continue
			}
			if _, err := executable(cli[0]); err == nil {
				fill(service, cliAccount)
			}
		}
		paused := maps.Clone(space.PausedAccounts)
		for service, id := range accounts {
			host := hosts[id]
			if id == cliAccount {
				host = map[string]string{"GitHub": "github.com", "GitLab": gitlab.CLIHost()}[service]
			}
			used := remotes[space.ID][host]
			if service == "Jira" {
				used = jiraSpaces[space.ID]
			}
			if used || len(settings.Spaces) == 1 || chosen && previous[space.ID].Accounts[service] == id {
				continue
			}
			if paused == nil {
				paused = map[string]string{}
			}
			paused[service] = id
			delete(accounts, service)
		}
		settings.Spaces[i].Accounts, settings.Spaces[i].PausedAccounts = accounts, paused
	}
	settings.SpacesVersion = spacesReady
	return a.saveMigratedSpaces(settings)
}

func (a *API) saveMigratedSpaces(settings AppSettings) error {
	raw, err := json.Marshal(map[string]any{"spaces": settings.Spaces, "spacesVersion": settings.SpacesVersion})
	if err != nil {
		return err
	}
	_, err = a.SetSettings(raw)
	return err
}

func legacyActiveAccounts(ctx context.Context) (map[string]string, map[string]string, string, error) {
	active, hosts := map[string]string{}, map[string]string{cliAccount: cliAccount}
	if tracker.DefaultSecretStore.Has(ctx, hostedService, "Soviff") {
		raw, err := tracker.DefaultSecretStore.Load(ctx, hostedService, "Soviff")
		if err != nil {
			return nil, nil, "", err
		}
		var saved struct {
			Accounts []tracker.HostedAccount
			Active   map[string]string
		}
		if err := json.Unmarshal([]byte(raw), &saved); err != nil {
			return nil, nil, "", errors.New("Invalid account store")
		}
		for _, account := range saved.Accounts {
			hosts[account.ID] = account.Host
			if saved.Active[account.Provider] == account.ID {
				active[account.Provider] = account.ID
			}
		}
	}
	if !tracker.HasJiraStore(ctx) {
		return active, hosts, "", nil
	}
	site, err := tracker.LegacyActiveJira(ctx)
	return active, hosts, site, err
}
