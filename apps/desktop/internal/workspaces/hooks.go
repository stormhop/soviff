package workspaces

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"gopkg.in/yaml.v3"
)

const configLimit = 256 << 10

type Hooks struct {
	Warning      string               `json:"warning,omitempty"`
	File         string               `json:"file,omitempty"`
	Setup        string               `json:"setup"`
	Archive      string               `json:"archive"`
	IssueCommand string               `json:"issueCommand"`
	Policy       string               `json:"setupAgentStartupPolicy"`
	Tabs         []model.WorkspaceTab `json:"defaultTabs"`
	Shared       []string             `json:"sharedDirectories"`
	Hash         string               `json:"hash"`
	ArchiveLocal bool                 `json:"-"`
}

var tabColor = regexp.MustCompile("^#([a-fA-F0-9]{3}|[a-fA-F0-9]{6})$")

func smallFile(root, name string) ([]byte, error) {
	path := filepath.Join(root, name)
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > configLimit {
		return nil, fmt.Errorf("%s must be a regular file of at most 256 KiB", name)
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, configLimit+1))
	if len(data) > configLimit {
		return nil, fmt.Errorf("%s exceeds 256 KiB", name)
	}
	return data, err
}
func ReadHooks(root string) (Hooks, error) {
	for _, name := range []string{"soviff.yaml"} {
		data, err := smallFile(root, name)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return Hooks{}, err
		}
		hooks, err := parseHooks(data)
		if err != nil {
			return Hooks{}, fmt.Errorf("%s: %w", name, err)
		}
		hooks.File = name
		return hooks, nil
	}
	return Hooks{Policy: "start-immediately"}, nil
}
func validateNode(n *yaml.Node, aliases, visits *int) error {
	*visits++
	if *visits > configLimit {
		return errors.New("YAML expansion limit exceeded")
	}
	if n.Kind == yaml.AliasNode {
		*aliases++
		if *aliases > 100 {
			return errors.New("YAML alias limit exceeded")
		}
		return validateNode(n.Alias, aliases, visits)
	}
	if n.Kind == yaml.MappingNode {
		seen := map[string]bool{}
		for i := 0; i < len(n.Content); i += 2 {
			k := n.Content[i]
			if k.Kind != yaml.ScalarNode {
				return errors.New("Expected scalar YAML key")
			}
			if seen[k.Value] {
				return fmt.Errorf("Duplicate key %q", k.Value)
			}
			seen[k.Value] = true
		}
	}
	for _, child := range n.Content {
		if err := validateNode(child, aliases, visits); err != nil {
			return err
		}
	}
	return nil
}
func field(v any) string {
	s, _ := v.(string)
	if len(s) > 64<<10 {
		return ""
	}
	return strings.TrimSpace(s)
}
func parseHooks(data []byte) (Hooks, error) {
	if len(data) > configLimit {
		return Hooks{}, errors.New("File exceeds 256 KiB")
	}
	var doc yaml.Node
	dec := yaml.NewDecoder(bytes.NewReader(data))
	if err := dec.Decode(&doc); err != nil {
		return Hooks{}, err
	}
	if err := dec.Decode(&yaml.Node{}); err != io.EOF {
		return Hooks{}, errors.New("Expected one YAML document")
	}
	if len(doc.Content) != 1 || doc.Content[0].Kind != yaml.MappingNode {
		return Hooks{}, errors.New("Expected YAML mapping")
	}
	var aliases, visits int
	if err := validateNode(&doc, &aliases, &visits); err != nil {
		return Hooks{}, err
	}
	var obj map[string]any
	if err := doc.Decode(&obj); err != nil {
		return Hooks{}, err
	}
	scripts, _ := obj["scripts"].(map[string]any)
	wt, _ := obj["worktree"].(map[string]any)
	h := Hooks{Setup: field(scripts["setup"]), Archive: field(scripts["archive"]), IssueCommand: field(obj["issueCommand"]), Policy: "start-immediately"}
	if obj["setupAgentStartupPolicy"] == "wait-for-setup" {
		h.Policy = "wait-for-setup"
	}
	tabs, _ := obj["defaultTabs"].([]any)
	if len(tabs) <= 256 {
		for _, item := range tabs {
			m, _ := item.(map[string]any)
			t := model.WorkspaceTab{Title: field(m["title"]), Command: field(m["command"]), Color: field(m["color"])}
			if !tabColor.MatchString(t.Color) {
				t.Color = ""
			}
			if t != (model.WorkspaceTab{}) {
				h.Tabs = append(h.Tabs, t)
			}
		}
	}
	dirs, _ := wt["sharedDirectories"].([]any)
	seen := map[string]bool{}
	for _, v := range dirs[:min(100, len(dirs))] {
		p := literalPath(field(v))
		if p != "" && !seen[p] {
			seen[p] = true
			h.Shared = append(h.Shared, p)
		}
	}
	h.hashCommands()
	return h, nil
}

func (h *Hooks) hashCommands() {
	if h.Setup == "" && h.IssueCommand == "" && !slices.ContainsFunc(h.Tabs, func(tab model.WorkspaceTab) bool { return tab.Command != "" }) {
		h.Hash = ""
		return
	}
	commands := []any{h.Setup, h.Tabs}
	if h.IssueCommand != "" {
		commands = append(commands, h.IssueCommand)
	}
	raw, _ := json.Marshal(commands)
	h.Hash = fmt.Sprintf("%x", sha256.Sum256(raw))
}

func ArchiveHash(script string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(script)))
}

func ArchiveTrusted(p model.Project, h Hooks, approved []string) bool {
	if h.Archive == "" || h.ArchiveLocal {
		return true
	}
	hash := ArchiveHash(h.Archive)
	return hash == p.TrustedArchiveHash || slices.Contains(approved, hash)
}

func EffectiveHooks(p model.Project, root string, agent bool) (Hooks, error) {
	h, err := ReadHooks(root)
	if err != nil {
		if p.CommandSourcePolicy != "local-only" {
			return Hooks{}, err
		}
		h = Hooks{Policy: "start-immediately", Warning: err.Error()}
	}
	effective := func(shared, local string) (string, bool) {
		local = strings.TrimSpace(local)
		switch p.CommandSourcePolicy {
		case "shared-only":
			return shared, false
		case "run-both":
			return strings.TrimSpace(shared + "\n" + local), false
		case "local-only":
			return local, true
		}
		if local != "" {
			return local, true
		}
		return shared, false
	}
	var local bool
	h.Setup, local = effective(h.Setup, p.LocalSetup)
	if local {
		h.IssueCommand = ""
	}
	h.Archive, h.ArchiveLocal = effective(h.Archive, p.LocalArchive)
	if p.SetupAgentStartupPolicy == "wait-for-setup" || p.SetupAgentStartupPolicy == "start-immediately" {
		h.Policy = p.SetupAgentStartupPolicy
	}
	for i := range h.Tabs {
		if local || agent && i == 0 {
			h.Tabs[i].Command = ""
		}
	}
	h.hashCommands()
	return h, nil
}
