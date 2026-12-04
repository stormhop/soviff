package orchestration

import (
	"embed"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

//go:embed guide
var guides embed.FS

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
	b, e := guides.ReadFile("guide/" + file)
	if e != nil {
		return "", e
	}
	if f["full"] != "" {
		entries, e := guides.ReadDir("guide/references")
		if e != nil {
			return "", e
		}
		for _, entry := range entries {
			v, e := guides.ReadFile("guide/references/" + entry.Name())
			if e != nil {
				return "", e
			}
			b = append(append(b, '\n'), v...)
		}
	}
	return string(b), nil
}
func Coverage(home string, install bool) (map[string]string, error) {
	result := map[string]string{}
	stub, e := guides.ReadFile("guide/stub.md")
	if e != nil {
		return nil, e
	}
	for _, agent := range []string{"claude", "codex"} {
		path := filepath.Join(home, "."+agent, "skills", "hunklo-orchestration", "SKILL.md")
		data, e := os.ReadFile(path)
		if e == nil && string(data) == string(stub) {
			result[agent] = "Ready"
			continue
		}
		if e != nil && !os.IsNotExist(e) {
			return nil, e
		}
		result[agent] = "Missing"
		if !install {
			continue
		}
		if e == nil {
			return nil, errors.New("A different skill already exists at " + path)
		}
		if e = os.MkdirAll(filepath.Dir(path), 0700); e != nil {
			return nil, e
		}
		fd, e := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if e != nil {
			return nil, e
		}
		_, e = fd.Write(stub)
		closeErr := fd.Close()
		if e != nil {
			return nil, e
		}
		if closeErr != nil {
			return nil, closeErr
		}
		result[agent] = "Ready"
	}
	return result, nil
}
