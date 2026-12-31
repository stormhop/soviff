package gitlab

import (
	"context"
	"encoding/json"
	"net/url"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
)

func Repositories(ctx context.Context, query string) ([]github.Repository, error) {
	path := "projects?membership=true&simple=true&archived=false&order_by=last_activity_at&per_page=20"
	if query != "" {
		path += "&search_namespaces=true&search=" + url.QueryEscape(query)
	}
	data, err := run(ctx, "", "api", path)
	if err != nil {
		return nil, err
	}
	var rows []struct {
		Name string `json:"path_with_namespace"`
		SSH  string `json:"ssh_url_to_repo"`
		HTTP string `json:"http_url_to_repo"`
	}
	if err := json.Unmarshal(data, &rows); err != nil {
		return nil, err
	}
	found := make([]github.Repository, 0, len(rows))
	for _, row := range rows {
		found = append(found, github.Repository{Name: row.Name, SSH: row.SSH, HTTP: row.HTTP})
	}
	return found, nil
}
