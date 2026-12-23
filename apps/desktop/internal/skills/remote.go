package skills

import (
	"errors"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

type Remote struct {
	URL  string
	Ref  string
	Path string
}

var shortRepo = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$`)

func ParseRemote(raw string) (Remote, error) {
	invalid := errors.New("Paste a link to a Git repository or a skill folder on GitHub or GitLab")
	raw = strings.TrimSpace(raw)
	if shortRepo.MatchString(raw) {
		raw = "https://github.com/" + raw
	} else if strings.HasPrefix(raw, "github.com/") || strings.HasPrefix(raw, "gitlab.com/") {
		raw = "https://" + raw
	}
	link, err := url.Parse(raw)
	if err != nil || link.Scheme != "https" || link.Hostname() == "" || link.User != nil {
		return Remote{}, invalid
	}
	parts := strings.FieldsFunc(link.Path, func(r rune) bool { return r == '/' })
	if len(parts) < 2 || slices.Contains(parts, "..") {
		return Remote{}, invalid
	}
	remote := Remote{}
	repo := parts
	for i := 2; i+1 < len(parts); i++ {
		if parts[i] != "tree" && parts[i] != "blob" {
			continue
		}
		end := i
		if parts[i-1] == "-" {
			end--
		} else if i != 2 {
			continue
		}
		repo, remote.Ref, remote.Path = parts[:end], parts[i+1], path.Join(parts[i+2:]...)
		break
	}
	if len(repo) < 2 || strings.HasPrefix(remote.Ref, "-") || link.Hostname() == "github.com" && len(repo) != 2 {
		return Remote{}, invalid
	}
	if path.Base(remote.Path) == fileName {
		remote.Path = strings.TrimPrefix(path.Dir(remote.Path), ".")
	}
	remote.URL = (&url.URL{Scheme: link.Scheme, Host: link.Host, Path: "/" + strings.Join(repo, "/")}).String()
	return remote, nil
}

type Candidate struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Content     string `json:"content"`
}

func Candidates(checkout, sub string) ([]Candidate, error) {
	root, err := filepath.EvalSymlinks(checkout)
	if err != nil {
		return nil, err
	}
	start, err := filepath.EvalSymlinks(filepath.Join(root, filepath.FromSlash(sub)))
	if err != nil {
		return nil, errors.New("The linked folder was not found in the repository")
	}
	if relative, err := filepath.Rel(root, start); err != nil || !filepath.IsLocal(relative) {
		return nil, errors.New("The linked folder was not found in the repository")
	}
	result := []Candidate{}
	err = filepath.WalkDir(start, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !entry.IsDir() {
			return nil
		}
		if entry.Name() == ".git" || entry.Name() == "node_modules" {
			return filepath.SkipDir
		}
		info, err := os.Lstat(filepath.Join(path, fileName))
		if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 {
			return nil
		}
		skill, err := load(path)
		if err != nil {
			return err
		}
		content, err := os.ReadFile(filepath.Join(path, fileName))
		if err != nil {
			return err
		}
		id, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		result = append(result, Candidate{ID: filepath.ToSlash(id), Name: skill.Name, Description: skill.Description, Content: string(content)})
		return filepath.SkipDir
	})
	if err != nil {
		return nil, err
	}
	if len(result) == 0 {
		return nil, errors.New("No skills found at this link")
	}
	return result, nil
}
