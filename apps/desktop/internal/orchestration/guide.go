package orchestration

import (
	"bytes"
	"embed"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

//go:embed guide
var guides embed.FS

func readGuide(path string) ([]byte, error) {
	data, err := guides.ReadFile(path)
	return unixLines(data), err
}

func unixLines(data []byte) []byte {
	return bytes.ReplaceAll(data, []byte("\r\n"), []byte("\n"))
}

func Guide(f Flags) (string, error) {
	if f["references"] == "true" {
		entries, e := guides.ReadDir("guide/references")
		if e != nil {
			return "", e
		}
		names := []string{}
		for _, v := range entries {
			names = append(names, "references/"+v.Name())
		}
		return strings.Join(names, "\n"), nil
	}
	file := f["reference"]
	if file != "" && (!fs.ValidPath(file) || !strings.HasPrefix(file, "references/")) {
		return "", errors.New("Unknown orchestration reference")
	}
	if file == "" {
		file = "orchestration.md"
	}
	b, e := readGuide("guide/" + file)
	if e != nil {
		return "", e
	}
	if f["full"] != "" {
		entries, e := guides.ReadDir("guide/references")
		if e != nil {
			return "", e
		}
		for _, entry := range entries {
			v, e := readGuide("guide/references/" + entry.Name())
			if e != nil {
				return "", e
			}
			b = append(append(b, '\n'), v...)
		}
	}
	return string(b), nil
}
func ServiceGuide(service string) (string, error) {
	b, err := readGuide("guide/" + service + ".md")
	return string(b), err
}

func Coverage(roots map[string]string, install bool) (map[string]string, error) {
	return skillCoverage(roots, "soviff-orchestration", "guide/stub.md", install)
}

func ServiceCoverage(roots map[string]string, service string, install bool) (map[string]string, error) {
	return skillCoverage(roots, "soviff-"+service, "guide/"+service+".md", install)
}

func skillCoverage(roots map[string]string, name, source string, install bool) (map[string]string, error) {
	result := map[string]string{}
	stub, err := readGuide(source)
	if err != nil {
		return nil, err
	}
	paths := make(map[string]string, len(roots))
	for _, agent := range []string{"claude", "codex"} {
		path := filepath.Join(roots[agent], "skills", name, "SKILL.md")
		data, err := os.ReadFile(path)
		switch {
		case err == nil && bytes.Equal(unixLines(data), stub):
			result[agent] = "Ready"
		case err == nil:
			result[agent] = "Custom skill"
			if install {
				return nil, errors.New("A different skill already exists at " + path)
			}
		case errors.Is(err, os.ErrNotExist):
			result[agent] = "Missing"
			paths[agent] = path
		default:
			return nil, err
		}
	}
	if install {
		for agent, path := range paths {
			if err := installSkill(path, stub); err != nil {
				return nil, err
			}
			result[agent] = "Ready"
		}
	}
	return result, nil
}

func installSkill(path string, contents []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(dir, ".skill-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, err = file.Write(contents)
	if err = errors.Join(err, file.Close()); err != nil {
		return err
	}
	if err = os.Link(file.Name(), path); errors.Is(err, os.ErrExist) {
		if current, readErr := os.ReadFile(path); readErr == nil && bytes.Equal(unixLines(current), contents) {
			return nil
		}
	}
	return err
}
