package api

import (
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

func gitlinkOID(repo, revision, path string) string {
	args := []string{"ls-files", "--stage", "-z"}
	if revision != "" {
		args = []string{"ls-tree", "-z", revision}
	}
	out, err := git(repo, append(append([]string{"--literal-pathspecs"}, args...), "--", path)...)
	if err != nil {
		return ""
	}
	for _, record := range strings.Split(out, "\x00") {
		header, name, ok := strings.Cut(record, "\t")
		fields := strings.Fields(header)
		if !ok || name != path || len(fields) != 3 || fields[0] != "160000" {
			continue
		}
		if revision != "" {
			return fields[2]
		}
		if fields[2] == "0" {
			return fields[1]
		}
	}
	return ""
}

func localSubmodule(repo, path string) (string, error) {
	root, err := os.OpenRoot(repo)
	if err != nil {
		return "", err
	}
	defer root.Close()
	if err = sidebarPath(root, path, false); err != nil {
		return "", err
	}
	if gitlinkOID(repo, "", path) == "" && gitlinkOID(repo, "HEAD", path) == "" {
		return "", errors.New("The path is not a tracked submodule")
	}
	location := filepath.Join(repo, path)
	actual, err := Root(location)
	if err != nil || actual != location {
		return "", errors.New("The submodule checkout is unavailable")
	}
	return location, nil
}

type submoduleChange struct {
	File
	Scope string `json:"scope"`
}

func submoduleChanges(repo, path, area string) ([]submoduleChange, error) {
	nested, err := localSubmodule(repo, path)
	if err != nil {
		return nil, err
	}
	staged := area == "staged"
	if !staged && area != "unstaged" {
		return nil, errors.New("Unknown submodule change area")
	}
	from, to := gitlinkOID(repo, "HEAD", path), gitlinkOID(repo, "", path)
	if !staged {
		if to != "" {
			from = to
		}
		to, err = commitRef(nested, "HEAD")
		if err != nil {
			return nil, err
		}
	}
	changes := []submoduleChange{}
	seen := map[string]bool{}
	add := func(scope, mode string, args []string) error {
		files, err := comparisonFiles(nested, args, mode)
		if err != nil {
			return err
		}
		for _, f := range files {
			key := scope + "\x00" + f.Path
			if seen[key] {
				continue
			}
			seen[key] = true
			changes = append(changes, submoduleChange{f, "diff:" + scope})
		}
		return nil
	}
	if from != "" && to != "" && from != to {
		if err := add("range:"+from+".."+to, "commit", []string{from, to}); err != nil {
			return nil, err
		}
	}
	if !staged {
		if err := add("unstaged", "unstaged", nil); err != nil {
			return nil, err
		}
		if err := add("staged", "staged", []string{"--cached"}); err != nil {
			return nil, err
		}
	}
	return changes, nil
}

func submoduleDiffScope(entity string) (path, inner string, err error) {
	value, ok := strings.CutPrefix(entity, "diff:submodule:")
	if !ok {
		return "", entity, nil
	}
	encoded, inner, ok := strings.Cut(value, ":")
	if !ok || (inner != "diff:unstaged" && inner != "diff:staged" && !strings.HasPrefix(inner, "diff:range:")) {
		return "", "", errors.New("Invalid submodule comparison")
	}
	path, err = url.PathUnescape(encoded)
	if err != nil || path == "" {
		return "", "", errors.New("Invalid submodule path")
	}
	return path, inner, nil
}

func gitlinkContent(oid string) editorFile {
	content := ""
	if oid != "" {
		content = "Subproject commit " + oid + "\n"
	}
	file := decodeEditorFile([]byte(content))
	file.Gitlink = true
	return file
}
