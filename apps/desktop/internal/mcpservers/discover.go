package mcpservers

import (
	"bytes"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"

	"github.com/BurntSushi/toml"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const configLimit = 16 << 20

type Source struct {
	Agent   string `json:"agent"`
	Project string `json:"project,omitempty"`
	Path    string `json:"path"`
	format  format
	folder  string
}

type format int

const (
	formatJSON format = iota
	formatClaude
	formatCodex
	formatVSCode
)

type Found struct {
	ID      string          `json:"id"`
	Server  model.MCPServer `json:"server"`
	Sources []Source        `json:"sources"`
	Secrets []string        `json:"secrets"`
	Problem string          `json:"problem,omitempty"`
}

type Failure struct {
	Source Source `json:"source"`
	Error  string `json:"error"`
}

type entry struct {
	Type              string            `json:"type" toml:"type"`
	Command           string            `json:"command" toml:"command"`
	Args              []string          `json:"args" toml:"args"`
	Env               map[string]string `json:"env" toml:"env"`
	EnvVars           []any             `json:"-" toml:"env_vars"`
	Cwd               string            `json:"cwd" toml:"cwd"`
	URL               string            `json:"url" toml:"url"`
	ServerURL         string            `json:"serverUrl" toml:"-"`
	HTTPURL           string            `json:"httpUrl" toml:"-"`
	Headers           map[string]string `json:"headers" toml:"-"`
	HTTPHeaders       map[string]string `json:"-" toml:"http_headers"`
	EnvHTTPHeaders    map[string]string `json:"-" toml:"env_http_headers"`
	BearerTokenEnvVar string            `json:"-" toml:"bearer_token_env_var"`
	Disabled          bool              `json:"disabled" toml:"-"`
	Enabled           *bool             `json:"-" toml:"enabled"`
}

type Project struct {
	Name, Path string
}

func Sources(home string, codexHomes, claudeHomes []string, projects []Project) []Source {
	var sources []Source
	add := func(agent, project, folder, path string, kind format) {
		if path != "" && !slices.ContainsFunc(sources, func(s Source) bool { return s.Path == path && s.folder == folder }) {
			sources = append(sources, Source{Agent: agent, Project: project, Path: path, format: kind, folder: folder})
		}
	}
	for _, root := range codexHomes {
		add("Codex", "", "", filepath.Join(root, "config.toml"), formatCodex)
	}
	add("Claude Code", "", "", filepath.Join(home, ".claude.json"), formatClaude)
	for _, root := range claudeHomes {
		if root != filepath.Join(home, ".claude") {
			add("Claude Code", "", "", filepath.Join(root, ".claude.json"), formatClaude)
		}
	}
	add("Antigravity", "", "", filepath.Join(home, ".gemini", "config", "mcp_config.json"), formatJSON)
	add("Gemini CLI", "", "", filepath.Join(home, ".gemini", "settings.json"), formatJSON)
	add("Cursor", "", "", filepath.Join(home, ".cursor", "mcp.json"), formatJSON)
	add("Windsurf", "", "", filepath.Join(home, ".codeium", "windsurf", "mcp_config.json"), formatJSON)
	desktop, code := appConfigs(home)
	add("Claude Desktop", "", "", desktop, formatJSON)
	add("VS Code", "", "", code, formatVSCode)
	for _, project := range projects {
		add("Claude Code", project.Name, project.Path, filepath.Join(home, ".claude.json"), formatClaude)
		add("Claude Code", project.Name, "", filepath.Join(project.Path, ".mcp.json"), formatJSON)
		add("Codex", project.Name, "", filepath.Join(project.Path, ".codex", "config.toml"), formatCodex)
		add("Cursor", project.Name, "", filepath.Join(project.Path, ".cursor", "mcp.json"), formatJSON)
		add("VS Code", project.Name, "", filepath.Join(project.Path, ".vscode", "mcp.json"), formatVSCode)
	}
	return sources
}

func appConfigs(home string) (desktop, code string) {
	switch runtime.GOOS {
	case "darwin":
		base := filepath.Join(home, "Library", "Application Support")
		return filepath.Join(base, "Claude", "claude_desktop_config.json"), filepath.Join(base, "Code", "User", "mcp.json")
	case "windows":
		base := os.Getenv("APPDATA")
		if base == "" {
			base = filepath.Join(home, "AppData", "Roaming")
		}
		return filepath.Join(base, "Claude", "claude_desktop_config.json"), filepath.Join(base, "Code", "User", "mcp.json")
	}
	return filepath.Join(home, ".config", "Claude", "claude_desktop_config.json"), filepath.Join(home, ".config", "Code", "User", "mcp.json")
}

func Discover(sources []Source) ([]Found, []Failure) {
	found, failures := []Found{}, []Failure{}
	for _, source := range sources {
		entries, err := read(source)
		if err != nil {
			failures = append(failures, Failure{Source: source, Error: "Could not read this configuration file"})
			continue
		}
		for _, name := range slices.Sorted(maps.Keys(entries)) {
			server, problem := convert(name, entries[name])
			index := slices.IndexFunc(found, func(f Found) bool { return f.Problem == problem && Same(f.Server, server) })
			if index >= 0 {
				found[index].Sources = append(found[index].Sources, source)
				found[index].Server.Enabled = found[index].Server.Enabled || server.Enabled
				continue
			}
			found = append(found, Found{
				ID: name + "\x00" + source.Path + "\x00" + source.folder, Server: server,
				Sources: []Source{source}, Secrets: secretNames(server), Problem: problem,
			})
		}
	}
	return found, failures
}

func Same(a, b model.MCPServer) bool {
	return a.Name == b.Name && a.NormalizedTransport() == b.NormalizedTransport() && a.Command == b.Command && a.URL == b.URL &&
		slices.Equal(a.Args, b.Args) && maps.Equal(a.Env, b.Env) && maps.Equal(a.Headers, b.Headers)
}

func Redact(server model.MCPServer) model.MCPServer {
	hide := func(values map[string]string) map[string]string {
		masked := make(map[string]string, len(values))
		for key := range values {
			masked[key] = ""
		}
		return masked
	}
	server.Env, server.Headers = hide(server.Env), hide(server.Headers)
	return server
}

func secretNames(server model.MCPServer) []string {
	names := slices.Collect(maps.Keys(server.Env))
	names = append(names, slices.Collect(maps.Keys(server.Headers))...)
	slices.Sort(names)
	if names == nil {
		names = []string{}
	}
	return names
}

func read(source Source) (map[string]entry, error) {
	info, err := os.Stat(source.Path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if info.IsDir() || info.Size() > configLimit {
		return nil, errors.New("not a configuration file")
	}
	data, err := os.ReadFile(source.Path)
	if err != nil {
		return nil, err
	}
	if len(bytes.TrimSpace(data)) == 0 {
		return nil, nil
	}
	if source.format == formatCodex {
		var config struct {
			Servers map[string]toml.Primitive `toml:"mcp_servers"`
		}
		meta, err := toml.Decode(string(data), &config)
		if err != nil {
			return nil, err
		}
		entries := map[string]entry{}
		for name, raw := range config.Servers {
			var value entry
			if meta.PrimitiveDecode(raw, &value) == nil {
				entries[name] = value
			}
		}
		return entries, nil
	}
	type servers struct {
		Servers map[string]json.RawMessage `json:"mcpServers"`
	}
	var config struct {
		servers
		Code     map[string]json.RawMessage `json:"servers"`
		Projects map[string]servers         `json:"projects"`
	}
	if source.format == formatVSCode {
		data = stripComments(data)
	}
	if err := json.Unmarshal(data, &config); err != nil {
		return nil, err
	}
	raw := config.Servers
	if source.format == formatVSCode {
		raw = config.Code
	}
	if source.format == formatClaude && source.folder != "" {
		raw = config.Projects[source.folder].Servers
	}
	entries := map[string]entry{}
	for name, item := range raw {
		var value entry
		if json.Unmarshal(item, &value) == nil {
			entries[name] = value
		}
	}
	return entries, nil
}

func stripComments(data []byte) []byte {
	var out bytes.Buffer
	quoted := false
	for i := 0; i < len(data); i++ {
		c := data[i]
		if quoted {
			out.WriteByte(c)
			if c == '\\' && i+1 < len(data) {
				i++
				out.WriteByte(data[i])
			} else if c == '"' {
				quoted = false
			}
			continue
		}
		switch {
		case c == '"':
			quoted = true
		case c == '/' && i+1 < len(data) && data[i+1] == '/':
			for i < len(data) && data[i] != '\n' {
				i++
			}
			i--
			continue
		case c == '/' && i+1 < len(data) && data[i+1] == '*':
			end := bytes.Index(data[i+2:], []byte("*/"))
			if end < 0 {
				return out.Bytes()
			}
			i += end + 3
			continue
		case c == ',':
			rest := bytes.TrimLeft(data[i+1:], " \t\r\n")
			if len(rest) > 0 && (rest[0] == '}' || rest[0] == ']') {
				continue
			}
		}
		out.WriteByte(c)
	}
	return out.Bytes()
}

var (
	envReference = regexp.MustCompile(`\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}`)
	reference    = regexp.MustCompile(`\$\{([^}]*)\}`)
	variable     = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*(:-.*)?$`)
	serverName   = regexp.MustCompile(`[^A-Za-z0-9_.-]+`)
)

func convert(name string, value entry) (model.MCPServer, string) {
	server := model.MCPServer{Name: strings.Trim(serverName.ReplaceAllString(name, "-"), "-"), Enabled: !value.Disabled && (value.Enabled == nil || *value.Enabled)}
	problem := ""
	clean := func(text string) string {
		text = envReference.ReplaceAllString(text, "$${$1}")
		for _, match := range reference.FindAllStringSubmatch(text, -1) {
			if !variable.MatchString(match[1]) {
				problem = "This server uses values that only its own app can fill in"
			}
		}
		return text
	}
	address := value.URL
	sse := strings.EqualFold(value.Type, "sse")
	if value.HTTPURL != "" {
		address = value.HTTPURL
	} else if address == "" {
		address = value.ServerURL
	}
	if value.Command == "" && address != "" {
		server.Transport, server.URL = "http", clean(address)
		if sse {
			server.Transport = "sse"
		}
		server.Headers = map[string]string{}
		for key, text := range value.Headers {
			server.Headers[key] = clean(text)
		}
		for key, text := range value.HTTPHeaders {
			server.Headers[key] = text
		}
		for key, from := range value.EnvHTTPHeaders {
			server.Headers[key] = "${" + from + "}"
		}
		if value.BearerTokenEnvVar != "" {
			server.Headers["Authorization"] = "Bearer ${" + value.BearerTokenEnvVar + "}"
		}
		return server, problem
	}
	server.Transport, server.Command = "stdio", clean(value.Command)
	server.Args, server.Env = []string{}, map[string]string{}
	for _, arg := range value.Args {
		server.Args = append(server.Args, clean(arg))
	}
	for key, text := range value.Env {
		server.Env[key] = clean(text)
	}
	for _, item := range value.EnvVars {
		if key, ok := item.(string); ok && server.Env[key] == "" {
			server.Env[key] = "${" + key + "}"
		}
	}
	if server.Command == "" {
		return server, "This server has no command or address"
	}
	if value.Cwd != "" {
		problem = "This server needs its own working folder"
	}
	return server, problem
}

func Expand(server model.MCPServer, lookup func(string) string) model.MCPServer {
	fill := func(text string) string {
		return reference.ReplaceAllStringFunc(text, func(match string) string {
			key, fallback, _ := strings.Cut(match[2:len(match)-1], ":-")
			if !variable.MatchString(key) {
				return match
			}
			if value := lookup(key); value != "" {
				return value
			}
			return fallback
		})
	}
	fillAll := func(values map[string]string) map[string]string {
		if values == nil {
			return nil
		}
		filled := make(map[string]string, len(values))
		for key, text := range values {
			filled[key] = fill(text)
		}
		return filled
	}
	server.Command, server.URL = fill(server.Command), fill(server.URL)
	args := make([]string, len(server.Args))
	for i, arg := range server.Args {
		args[i] = fill(arg)
	}
	server.Args, server.Env, server.Headers = args, fillAll(server.Env), fillAll(server.Headers)
	return server
}
