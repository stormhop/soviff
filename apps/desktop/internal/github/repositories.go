package github

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
)

type Repository struct {
	Name string
	SSH  string
	HTTP string
}

func (r Repository) Host() string {
	u, err := url.Parse(r.HTTP)
	if err != nil {
		return ""
	}
	return u.Host
}

func Repositories(ctx context.Context, query string) ([]Repository, error) {
	data, err := Run(ctx, "", "api", "user/repos?per_page=100&sort=pushed")
	if err != nil {
		return nil, err
	}
	var rows []struct {
		Name string `json:"full_name"`
		SSH  string `json:"ssh_url"`
		HTTP string `json:"clone_url"`
	}
	if err := json.Unmarshal(data, &rows); err != nil {
		return nil, err
	}
	found := []Repository{}
	for _, row := range rows {
		if strings.Contains(strings.ToLower(row.Name), strings.ToLower(query)) && len(found) < 20 {
			found = append(found, Repository{Name: row.Name, SSH: row.SSH, HTTP: row.HTTP})
		}
	}
	return found, nil
}
