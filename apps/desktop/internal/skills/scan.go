package skills

import (
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

const (
	KindHome    = "home"
	KindProject = "project"
	KindPlugin  = "plugin"

	fileName  = "SKILL.md"
	maxDepth  = 3
	headLimit = 64 << 10
)

type Source struct {
	ID        string   `json:"id"`
	Label     string   `json:"label"`
	Folder    string   `json:"folder"`
	Path      string   `json:"path"`
	Kind      string   `json:"kind"`
	Agents    []string `json:"agents"`
	ProjectID string   `json:"projectId,omitempty"`
	Project   string   `json:"project,omitempty"`
	Writable  bool     `json:"writable"`
	Exists    bool     `json:"exists"`
	Count     int      `json:"count"`
}

type Skill struct {
	Path        string   `json:"path"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Kind        string   `json:"kind"`
	Agents      []string `json:"agents"`
	Sources     []string `json:"sources"`
	Locations   []string `json:"locations"`
	Plugin      string   `json:"plugin,omitempty"`
	ProjectID   string   `json:"projectId,omitempty"`
	Project     string   `json:"project,omitempty"`
	Managed     bool     `json:"managed"`
	Updated     string   `json:"updated,omitempty"`
}

type Catalog struct {
	Skills  []Skill  `json:"skills"`
	Sources []Source `json:"sources"`
}

type Metadata struct {
	Name        string `yaml:"name"`
	Description string `yaml:"description"`
}

type found struct {
	dir     string
	plugin  string
	managed bool
}

func Scan(sources []Source) Catalog {
	catalog := Catalog{Skills: []Skill{}, Sources: make([]Source, 0, len(sources))}
	index := map[string]int{}
	for _, source := range sources {
		info, err := os.Stat(source.Path)
		source.Exists = err == nil && info.IsDir()
		var entries []found
		if source.Exists {
			switch source.Folder {
			case "codex-plugins":
				entries = codexPlugins(source.Path)
			case "claude-plugins":
				entries = claudePlugins(source.Path)
			default:
				entries = walk(source.Path, maxDepth, !source.Writable)
			}
		}
		source.Count = len(entries)
		for _, entry := range entries {
			real, err := resolveDir(entry.dir)
			if err != nil {
				continue
			}
			if i, ok := index[real]; ok {
				merge(&catalog.Skills[i], source, entry)
				continue
			}
			skill, err := load(entry.dir)
			if err != nil {
				continue
			}
			skill.Kind = source.Kind
			skill.Agents = slices.Clone(source.Agents)
			skill.Sources = []string{source.ID}
			skill.Locations = []string{entry.dir}
			skill.Plugin = entry.plugin
			skill.ProjectID = source.ProjectID
			skill.Project = source.Project
			skill.Managed = entry.managed
			index[real] = len(catalog.Skills)
			catalog.Skills = append(catalog.Skills, skill)
		}
		catalog.Sources = append(catalog.Sources, source)
	}
	sort.SliceStable(catalog.Skills, func(i, j int) bool {
		a, b := catalog.Skills[i], catalog.Skills[j]
		if x, y := strings.ToLower(a.Name), strings.ToLower(b.Name); x != y {
			return x < y
		}
		return a.Path < b.Path
	})
	return catalog
}

func merge(skill *Skill, source Source, entry found) {
	for _, agent := range source.Agents {
		if !slices.Contains(skill.Agents, agent) {
			skill.Agents = append(skill.Agents, agent)
		}
	}
	if !slices.Contains(skill.Sources, source.ID) {
		skill.Sources = append(skill.Sources, source.ID)
	}
	if !slices.Contains(skill.Locations, entry.dir) {
		skill.Locations = append(skill.Locations, entry.dir)
	}
	if linked(filepath.Dir(skill.Path)) && !linked(entry.dir) {
		skill.Path = filepath.Join(entry.dir, fileName)
	}
	skill.Managed = skill.Managed || entry.managed
}

func resolveDir(path string) (string, error) {
	for range 32 {
		target, err := os.Readlink(path)
		if err != nil {
			break
		}
		if !filepath.IsAbs(target) {
			target = filepath.Join(filepath.Dir(path), target)
		}
		path = target
	}
	return filepath.EvalSymlinks(path)
}

func linked(path string) bool {
	_, err := os.Readlink(path)
	return err == nil
}

func walk(dir string, depth int, managed bool) []found {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var result []found
	for _, entry := range entries {
		name := entry.Name()
		if name == "node_modules" || strings.HasPrefix(name, ".") && name != ".system" {
			continue
		}
		path := filepath.Join(dir, name)
		if info, err := os.Stat(path); err != nil || !info.IsDir() {
			continue
		}
		owned := managed || name == ".system" || name == "synced"
		if info, err := os.Stat(filepath.Join(path, fileName)); err == nil && info.Mode().IsRegular() {
			result = append(result, found{dir: path, managed: owned})
			continue
		}
		if depth > 1 {
			result = append(result, walk(path, depth-1, owned)...)
		}
	}
	return result
}

func pluginSkills(root, plugin string) []found {
	entries := walk(filepath.Join(root, "skills"), 2, true)
	for i := range entries {
		entries[i].plugin = plugin
	}
	return entries
}

func codexPlugins(root string) []found {
	var result []found
	plugins, _ := filepath.Glob(filepath.Join(escapeGlob(root), "*", "*"))
	for _, plugin := range plugins {
		versions, err := os.ReadDir(plugin)
		if err != nil {
			continue
		}
		latest := ""
		var newest time.Time
		for _, version := range versions {
			info, err := version.Info()
			if err != nil || !version.IsDir() || strings.HasPrefix(version.Name(), ".") {
				continue
			}
			if latest == "" || !info.ModTime().Before(newest) {
				latest, newest = version.Name(), info.ModTime()
			}
		}
		if latest != "" {
			result = append(result, pluginSkills(filepath.Join(plugin, latest), filepath.Base(plugin))...)
		}
	}
	return result
}

func escapeGlob(path string) string {
	if os.PathSeparator == '\\' {
		return path
	}
	return strings.NewReplacer(`\`, `\\`, `*`, `\*`, `?`, `\?`, `[`, `\[`).Replace(path)
}

func claudePlugins(root string) []found {
	data, err := os.ReadFile(filepath.Join(root, "installed_plugins.json"))
	if err != nil {
		return nil
	}
	var manifest struct {
		Plugins map[string]json.RawMessage `json:"plugins"`
	}
	if json.Unmarshal(data, &manifest) != nil {
		return nil
	}
	type install struct {
		Path string `json:"installPath"`
	}
	names := make([]string, 0, len(manifest.Plugins))
	for name := range manifest.Plugins {
		names = append(names, name)
	}
	sort.Strings(names)
	var result []found
	seen := map[string]bool{}
	for _, name := range names {
		var installs []install
		if json.Unmarshal(manifest.Plugins[name], &installs) != nil {
			var single install
			if json.Unmarshal(manifest.Plugins[name], &single) != nil {
				continue
			}
			installs = []install{single}
		}
		plugin, _, _ := strings.Cut(name, "@")
		for _, item := range installs {
			if !filepath.IsAbs(item.Path) || seen[item.Path] {
				continue
			}
			seen[item.Path] = true
			result = append(result, pluginSkills(item.Path, plugin)...)
		}
	}
	return result
}

func load(dir string) (Skill, error) {
	path := filepath.Join(dir, fileName)
	file, err := os.Open(path)
	if err != nil {
		return Skill{}, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return Skill{}, err
	}
	data, err := io.ReadAll(io.LimitReader(file, headLimit))
	if err != nil {
		return Skill{}, err
	}
	meta, _ := Parse(string(data))
	if meta.Name == "" {
		meta.Name = filepath.Base(dir)
	}
	skill := Skill{Path: path, Name: meta.Name, Description: meta.Description}
	if info.ModTime().Year() >= 1990 {
		skill.Updated = info.ModTime().UTC().Format(time.RFC3339)
	}
	return skill, nil
}

func Parse(content string) (Metadata, error) {
	var meta Metadata
	content = strings.ReplaceAll(strings.TrimPrefix(content, "\uFEFF"), "\r\n", "\n")
	rest, ok := strings.CutPrefix(content, "---\n")
	if !ok {
		return meta, errors.New("SKILL.md must start with a --- block")
	}
	head, _, ok := strings.Cut("\n"+rest, "\n---")
	if !ok {
		return meta, errors.New("The --- block in SKILL.md is not closed")
	}
	err := yaml.Unmarshal([]byte(head), &meta)
	if err != nil {
		meta = Metadata{}
		for _, line := range strings.Split(head, "\n") {
			if value, ok := strings.CutPrefix(line, "name:"); ok {
				meta.Name = strings.Trim(strings.TrimSpace(value), `"'`)
			} else if value, ok := strings.CutPrefix(line, "description:"); ok {
				meta.Description = strings.Trim(strings.TrimSpace(value), `"'`)
			}
		}
		err = errors.New("The --- block in SKILL.md is not valid YAML")
	}
	meta.Name = strings.TrimSpace(meta.Name)
	meta.Description = strings.Join(strings.Fields(meta.Description), " ")
	return meta, err
}

func Validate(content string) error {
	meta, err := Parse(content)
	if err != nil {
		return err
	}
	if meta.Name == "" || meta.Description == "" {
		return errors.New("SKILL.md needs a name and a description")
	}
	return nil
}
