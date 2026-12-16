package cliupdate

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"golang.org/x/mod/semver"
)

type Agent struct {
	ID     string
	Kind   string
	Name   string
	Binary string
}

type Update struct {
	Agent     string `json:"agent"`
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	Installed string `json:"installed"`
	Latest    string `json:"latest"`
	Runnable  bool   `json:"runnable"`
	Command   string `json:"command"`
}

type Plan struct {
	Runnable bool
	Args     []string
	Command  string
}

var versionPattern = regexp.MustCompile(`(?:^|[^\w.-])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)`)

func ParseVersion(output string) string {
	for _, line := range strings.Split(output, "\n") {
		if m := versionPattern.FindStringSubmatch(strings.TrimSpace(line)); m != nil {
			return m[1]
		}
	}
	return ""
}

func Newer(latest, installed string) bool {
	if latest == "" || installed == "" || !semver.IsValid("v"+latest) || !semver.IsValid("v"+installed) {
		return false
	}
	return semver.Compare("v"+latest, "v"+installed) > 0
}

func Supported(kind string) bool {
	return kind == "codex" || kind == "claude" || kind == "antigravity"
}

func Package(kind string) string {
	switch kind {
	case "codex":
		return "@openai/codex"
	case "claude":
		return "@anthropic-ai/claude-code"
	}
	return ""
}

func homebrew(keg, realPath string) string {
	m := regexp.MustCompile(`/(Caskroom|Cellar)/([^/]+)/`).FindStringSubmatch(filepath.ToSlash(realPath))
	if m == nil || m[2] != keg {
		return ""
	}
	if m[1] == "Caskroom" {
		return "brew upgrade --cask " + keg
	}
	return "brew upgrade " + keg
}

func PlanFor(kind, installed, realPath string) Plan {
	path := filepath.ToSlash(realPath)
	switch kind {
	case "claude":
		if command := homebrew("claude-code", path); command != "" {
			return Plan{Command: command}
		}
		if strings.Contains(path, "/node_modules/") || strings.EqualFold(filepath.Ext(path), ".cmd") {
			return Plan{Command: "npm install -g @anthropic-ai/claude-code@latest"}
		}
		return Plan{Runnable: true, Args: []string{"update"}}
	case "codex":
		if command := homebrew("codex", path); command != "" {
			return Plan{Command: command}
		}
		if strings.Contains(path, "/node_modules/") || strings.EqualFold(filepath.Ext(path), ".cmd") {
			return Plan{Command: "npm install -g @openai/codex@latest"}
		}
		if semver.IsValid("v"+installed) && semver.Compare("v"+installed, "v0.126.0") >= 0 {
			return Plan{Runnable: true, Args: []string{"update"}}
		}
		return Plan{Command: "npm install -g @openai/codex@latest"}
	case "antigravity":
		if command := homebrew("antigravity", path); command != "" {
			return Plan{Command: command}
		}
		if command := homebrew("agy", path); command != "" {
			return Plan{Command: command}
		}
		return Plan{Runnable: true, Args: []string{"update"}}
	}
	return Plan{}
}

type Checker struct {
	Resolve func(binary string) (string, error)
	Exec    func(ctx context.Context, path string, args ...string) (string, error)
	Latest  func(ctx context.Context, pkg string) (string, error)
	mu      sync.Mutex
	cache   map[string]cached
	running map[string]bool
}

type cached struct {
	version string
	at      time.Time
}

func New(resolve func(string) (string, error)) *Checker {
	return &Checker{Resolve: resolve, Exec: runCommand, Latest: defaultLatest}
}

const antigravityManifestBase = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/"

func defaultLatest(ctx context.Context, kind string) (string, error) {
	if kind == "antigravity" {
		return antigravityLatest(ctx)
	}
	pkg := Package(kind)
	if pkg == "" {
		return "", fmt.Errorf("unknown CLI kind %q", kind)
	}
	return npmLatest(ctx, pkg)
}

func antigravityLatest(ctx context.Context) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, antigravityManifestBase+runtime.GOOS+"_"+runtime.GOARCH+".json", nil)
	if err != nil {
		return "", err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("antigravity manifest answered %d", res.StatusCode)
	}
	var body struct {
		Version string `json:"version"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return "", err
	}
	return strings.TrimSpace(body.Version), nil
}

func runCommand(ctx context.Context, path string, args ...string) (string, error) {
	out, err := provider.CommandContext(ctx, path, args...).CombinedOutput()
	return string(out), err
}

func npmLatest(ctx context.Context, pkg string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://registry.npmjs.org/"+url.PathEscape(pkg)+"/latest", nil)
	if err != nil {
		return "", err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("npm registry answered %d", res.StatusCode)
	}
	var body struct {
		Version string `json:"version"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return "", err
	}
	return body.Version, nil
}

func (c *Checker) latest(ctx context.Context, kind string) string {
	c.mu.Lock()
	if c.cache == nil {
		c.cache = map[string]cached{}
	}
	hit, ok := c.cache[kind]
	c.mu.Unlock()
	if ok && hit.version != "" && time.Since(hit.at) < time.Hour {
		return hit.version
	}
	lookup, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	version, err := c.Latest(lookup, kind)
	if err != nil || version == "" {
		return hit.version
	}
	c.mu.Lock()
	c.cache[kind] = cached{version: version, at: time.Now()}
	c.mu.Unlock()
	return version
}

func (c *Checker) inspect(ctx context.Context, agent Agent) (string, string, error) {
	path, err := c.Resolve(agent.Binary)
	if err != nil {
		return "", "", err
	}
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		real = path
	}
	probe, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	out, err := c.Exec(probe, path, "--version")
	if err != nil {
		return "", "", err
	}
	version := ParseVersion(out)
	if version == "" {
		return "", "", errors.New("Unknown CLI version")
	}
	return path, version + "\x00" + real, nil
}

func (c *Checker) Check(ctx context.Context, agents []Agent) []Update {
	updates := []Update{}
	seen := map[string]bool{}
	for _, agent := range agents {
		if !Supported(agent.Kind) || seen[agent.Kind+agent.Binary] {
			continue
		}
		seen[agent.Kind+agent.Binary] = true
		_, info, err := c.inspect(ctx, agent)
		if err != nil {
			continue
		}
		installed, real, _ := strings.Cut(info, "\x00")
		plan := PlanFor(agent.Kind, installed, real)
		if !plan.Runnable && plan.Command == "" {
			continue
		}
		latest := c.latest(ctx, agent.Kind)
		if !Newer(latest, installed) {
			continue
		}
		updates = append(updates, Update{Agent: agent.ID, Kind: agent.Kind, Name: agent.Name, Installed: installed, Latest: latest, Runnable: plan.Runnable, Command: plan.Command})
	}
	return updates
}

func (c *Checker) Run(ctx context.Context, agent Agent) error {
	c.mu.Lock()
	if c.running == nil {
		c.running = map[string]bool{}
	}
	if c.running[agent.ID] {
		c.mu.Unlock()
		return errors.New("Update is already running")
	}
	c.running[agent.ID] = true
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		delete(c.running, agent.ID)
		c.mu.Unlock()
	}()
	path, info, err := c.inspect(ctx, agent)
	if err != nil {
		return err
	}
	installed, real, _ := strings.Cut(info, "\x00")
	plan := PlanFor(agent.Kind, installed, real)
	if !plan.Runnable {
		if plan.Command == "" {
			return errors.New("This runtime receives updates from its desktop app")
		}
		return fmt.Errorf("Run %s in a terminal", plan.Command)
	}
	update, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	out, err := c.Exec(update, path, plan.Args...)
	if err != nil {
		tail := strings.TrimSpace(out)
		if len(tail) > 600 {
			tail = tail[len(tail)-600:]
		}
		if tail == "" {
			return err
		}
		return errors.New(tail)
	}
	return nil
}
