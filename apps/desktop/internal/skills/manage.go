package skills

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/dirlink"
	"gopkg.in/yaml.v3"
)

const (
	maxSkillFiles = 2000
	maxSkillBytes = 50 << 20
)

var skillName = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)

func Create(name, description, body string, targets []Source) (string, error) {
	name, description = strings.TrimSpace(name), strings.Join(strings.Fields(description), " ")
	if !skillName.MatchString(name) {
		return "", errors.New("Use lowercase letters, numbers and hyphens in the skill name")
	}
	if description == "" {
		return "", errors.New("Describe when agents should use this skill")
	}
	head, err := yaml.Marshal(struct {
		Name        string `yaml:"name"`
		Description string `yaml:"description"`
	}{name, description})
	if err != nil {
		return "", err
	}
	body = strings.TrimSpace(body)
	if body == "" {
		body = "# " + name
	}
	content := "---\n" + string(head) + "---\n\n" + body + "\n"
	return place(name, targets, func(dir string) error {
		return os.WriteFile(filepath.Join(dir, fileName), []byte(content), 0644)
	})
}

func Install(source string, targets []Source) (string, error) {
	return place(installName(source), targets, func(dir string) error { return copyTree(source, dir) })
}

func installName(dir string) string {
	name := strings.ToLower(filepath.Base(dir))
	if skill, err := load(dir); err == nil && skillName.MatchString(skill.Name) {
		name = skill.Name
	}
	return name
}

func place(name string, targets []Source, fill func(string) error) (string, error) {
	if !skillName.MatchString(name) {
		return "", errors.New("Use lowercase letters, numbers and hyphens in the skill name")
	}
	var parents []string
	for _, target := range targets {
		if !target.Writable {
			return "", errors.New("Choose a folder for the skill")
		}
		if err := os.MkdirAll(target.Path, 0755); err != nil {
			return "", err
		}
		parent, err := filepath.EvalSymlinks(target.Path)
		if err != nil {
			return "", err
		}
		if slices.Contains(parents, parent) {
			continue
		}
		if _, err := os.Lstat(filepath.Join(parent, name)); err == nil {
			return "", errors.New("A skill already exists at " + filepath.Join(target.Path, name))
		} else if !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
		parents = append(parents, parent)
	}
	if len(parents) == 0 {
		return "", errors.New("Choose a folder for the skill")
	}
	staged, err := os.MkdirTemp(parents[0], ".soviff-skill-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(staged)
	if err = fill(staged); err != nil {
		return "", err
	}
	if err = os.Chmod(staged, 0755); err != nil {
		return "", err
	}
	primary := filepath.Join(parents[0], name)
	if err = os.Rename(staged, primary); err != nil {
		return "", err
	}
	created := []string{}
	for _, parent := range parents[1:] {
		link := filepath.Join(parent, name)
		target := primary
		if runtime.GOOS != "windows" {
			if relative, relErr := filepath.Rel(parent, primary); relErr == nil {
				target = relative
			}
		}
		if err = dirlink.Create(target, link); err != nil {
			for _, path := range created {
				_ = os.Remove(path)
			}
			_ = os.RemoveAll(primary)
			return "", err
		}
		created = append(created, link)
	}
	return filepath.Join(targets[0].Path, name, fileName), nil
}

func copyTree(source, dest string) error {
	files, size := 0, int64(0)
	return filepath.WalkDir(source, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(source, path)
		if err != nil || relative == "." {
			return err
		}
		if entry.Name() == ".git" {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		target := filepath.Join(dest, relative)
		if entry.IsDir() {
			return os.Mkdir(target, 0755)
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return errors.New("The skill contains a link or a special file: " + filepath.ToSlash(relative))
		}
		files++
		size += info.Size()
		if files > maxSkillFiles || size > maxSkillBytes {
			return errors.New("The skill is larger than 50 MB or has too many files")
		}
		input, err := os.Open(path)
		if err != nil {
			return err
		}
		defer input.Close()
		output, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644|info.Mode().Perm()&0111)
		if err != nil {
			return err
		}
		_, err = io.Copy(output, input)
		return errors.Join(err, output.Close())
	})
}

func Remove(skill Skill, trash func(string) error) error {
	if skill.Managed {
		return errors.New("This skill is managed by its plugin or agent")
	}
	var links []string
	for _, dir := range skill.Locations {
		if _, err := os.Lstat(dir); errors.Is(err, fs.ErrNotExist) {
			continue
		} else if err != nil {
			return err
		}
		if linked(dir) {
			links = append(links, dir)
			continue
		}
		if err := trash(dir); err != nil {
			return err
		}
	}
	for _, link := range links {
		if err := os.Remove(link); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}
