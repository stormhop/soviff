package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"

	"github.com/stormhop/soviff/apps/desktop/internal/mcpservers"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type foundMCPServer struct {
	mcpservers.Found
	Added bool `json:"added"`
}

type mcpDiscovery struct {
	Servers  []foundMCPServer     `json:"servers"`
	Failures []mcpservers.Failure `json:"failures"`
}

func (a *API) discoverMCPServers() ([]mcpservers.Found, []mcpservers.Failure, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, nil, err
	}
	codexHomes, claudeHomes := []string{filepath.Join(home, ".codex")}, []string{}
	var projects []mcpservers.Project
	if a.Harness != nil && a.Harness.db != nil {
		if roots, err := a.Harness.agentHomes(); err == nil {
			codexHomes = append(codexHomes, roots["codex"])
			claudeHomes = append(claudeHomes, roots["claude"])
		}
		known, err := a.Harness.db.Projects()
		if err != nil {
			return nil, nil, err
		}
		for _, project := range known {
			projects = append(projects, mcpservers.Project{Name: project.DisplayName, Path: project.Path})
		}
	}
	found, failures := mcpservers.Discover(mcpservers.Sources(home, codexHomes, claudeHomes, projects))
	return found, failures, nil
}

func (a *API) listFoundMCPServers() (mcpDiscovery, error) {
	found, failures, err := a.discoverMCPServers()
	if err != nil {
		return mcpDiscovery{}, err
	}
	settings, err := a.GetSettings()
	if err != nil {
		return mcpDiscovery{}, err
	}
	result := mcpDiscovery{Servers: make([]foundMCPServer, 0, len(found)), Failures: failures}
	for _, item := range found {
		added := slices.ContainsFunc(settings.MCPServers, func(server model.MCPServer) bool { return sameMCPServer(server, item.Server) })
		item.Server = mcpservers.Redact(item.Server)
		result.Servers = append(result.Servers, foundMCPServer{Found: item, Added: added})
	}
	return result, nil
}

func sameMCPServer(saved, found model.MCPServer) bool {
	saved.Name = found.Name
	return mcpservers.Same(saved, found)
}

func freeMCPName(name string, servers []model.MCPServer, found []mcpservers.Found, own model.MCPServer) string {
	free := name
	taken := func() bool {
		return slices.ContainsFunc(servers, func(server model.MCPServer) bool { return server.Name == free }) ||
			slices.ContainsFunc(found, func(item mcpservers.Found) bool {
				return item.Server.Name == free && !sameMCPServer(own, item.Server)
			})
	}
	for n := 2; taken(); n++ {
		free = fmt.Sprintf("%s-%d", name, n)
	}
	return free
}

func (a *API) importMCPServers(ids []string) (map[string]any, error) {
	found, _, err := a.discoverMCPServers()
	if err != nil {
		return nil, err
	}
	settings, err := a.GetSettings()
	if err != nil {
		return nil, err
	}
	servers := slices.Clone(settings.MCPServers)
	names := []string{}
	for _, id := range ids {
		index := slices.IndexFunc(found, func(item mcpservers.Found) bool { return item.ID == id })
		if index < 0 {
			return nil, errors.New("This server is no longer in the agent configuration. Refresh the list")
		}
		item := found[index]
		if item.Problem != "" {
			return nil, errors.New(item.Problem)
		}
		if slices.ContainsFunc(servers, func(server model.MCPServer) bool { return sameMCPServer(server, item.Server) }) {
			continue
		}
		server := item.Server
		server.Enabled = true
		server.Name = freeMCPName(server.Name, servers, found, item.Server)
		servers = append(servers, server)
		names = append(names, server.Name)
	}
	if len(names) > 0 {
		patch, err := json.Marshal(map[string]any{"mcpServers": servers})
		if err != nil {
			return nil, err
		}
		if settings, err = a.SetSettings(patch); err != nil {
			return nil, err
		}
	}
	return map[string]any{"settings": settings, "names": names}, nil
}

func (a *API) checkMCPServer(ctx context.Context, name string) (mcpservers.Check, error) {
	settings, err := a.GetSettings()
	if err != nil {
		return mcpservers.Check{}, err
	}
	index := slices.IndexFunc(settings.MCPServers, func(server model.MCPServer) bool { return server.Name == name })
	if index < 0 {
		return mcpservers.Check{}, errors.New("This MCP server is not configured")
	}
	env := cliEnvironment()
	return mcpservers.Test(ctx, expandMCPServer(settings.MCPServers[index], env), env), nil
}

func expandMCPServer(server model.MCPServer, env []string) model.MCPServer {
	return mcpservers.Expand(server, func(name string) string {
		value, _ := envValue(env, name)
		return value
	})
}
