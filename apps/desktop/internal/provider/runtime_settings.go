package provider

import (
	"encoding/json"
	"errors"
	"os"
	"slices"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

func writeMCPConfig(servers []model.MCPServer) (string, func(), error) {
	return writeMCPConfigWithExtra(servers, nil)
}

func writeMCPConfigWithExtra(servers []model.MCPServer, extra map[string]any) (string, func(), error) {
	if len(servers) == 0 {
		if len(extra) == 0 {
			return "", func() {}, nil
		}
	}
	values := map[string]any{}
	for _, server := range servers {
		if !server.Enabled {
			continue
		}
		switch server.NormalizedTransport() {
		case "http", "sse":
			entry := map[string]any{
				"type": server.NormalizedTransport(),
				"url":  server.URL,
			}
			if len(server.Headers) > 0 {
				entry["headers"] = server.Headers
			}
			values[server.Name] = entry
		default:
			values[server.Name] = map[string]any{
				"command": server.Command,
				"args":    server.Args,
				"env":     server.Env,
			}
		}
	}
	for name, value := range extra {
		values[name] = value
	}
	if len(values) == 0 {
		return "", func() {}, nil
	}
	data, err := json.Marshal(map[string]any{"mcpServers": values})
	if err != nil {
		return "", nil, err
	}
	file, err := os.CreateTemp("", "soviff-mcp-*.json")
	if err != nil {
		return "", nil, err
	}
	name := file.Name()
	if err := file.Chmod(0600); err != nil {
		_ = file.Close()
		_ = os.Remove(name)
		return "", nil, err
	}
	if _, err := file.Write(data); err != nil {
		_ = file.Close()
		_ = os.Remove(name)
		return "", nil, err
	}
	if err := file.Close(); err != nil {
		_ = os.Remove(name)
		return "", nil, err
	}
	return name, func() { _ = os.Remove(name) }, nil
}

func codexMCPOverrides(servers []model.MCPServer) []string {
	var overrides []string
	for _, server := range servers {
		if !server.Enabled {
			continue
		}
		prefix := "mcp_servers." + strconv.Quote(server.Name) + "."
		switch server.NormalizedTransport() {
		case "http", "sse":
			overrides = append(overrides, prefix+"url="+strconv.Quote(server.URL))
			if len(server.Headers) > 0 {
				headerKeys := make([]string, 0, len(server.Headers))
				for key := range server.Headers {
					headerKeys = append(headerKeys, key)
				}
				slices.Sort(headerKeys)
				headerValues := make([]string, 0, len(headerKeys))
				for _, key := range headerKeys {
					headerValues = append(headerValues, strconv.Quote(key)+"="+strconv.Quote(server.Headers[key]))
				}
				overrides = append(overrides, prefix+"http_headers={"+strings.Join(headerValues, ",")+"}")
			}
		default:
			overrides = append(overrides, prefix+"command="+strconv.Quote(server.Command))
			args := make([]string, len(server.Args))
			for i, arg := range server.Args {
				args[i] = strconv.Quote(arg)
			}
			overrides = append(overrides, prefix+"args=["+strings.Join(args, ",")+"]")
			envKeys := make([]string, 0, len(server.Env))
			for key := range server.Env {
				envKeys = append(envKeys, key)
			}
			slices.Sort(envKeys)
			envValues := make([]string, 0, len(envKeys))
			for _, key := range envKeys {
				envValues = append(envValues, strconv.Quote(key)+"="+strconv.Quote(server.Env[key]))
			}
			overrides = append(overrides, prefix+"env={"+strings.Join(envValues, ",")+"}")
		}
	}
	return overrides
}

func mcpConfigError(err error) error {
	if err == nil {
		return nil
	}
	return errors.New("Could not prepare MCP server configuration")
}
