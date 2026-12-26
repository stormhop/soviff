package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
)

type UserSuggestion struct {
	Username  string `json:"username"`
	Name      string `json:"name,omitempty"`
	AvatarURL string `json:"avatarUrl,omitempty"`
}

type UserSearch struct {
	Host  string           `json:"host"`
	Users []UserSuggestion `json:"users"`
}

func SearchUsers(ctx context.Context, repo, query string) (UserSearch, error) {
	result := UserSearch{Host: Host(ctx), Users: []UserSuggestion{}}
	query = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(query), "@"))
	if repo == "" && query == "" && strings.EqualFold(result.Host, "gitlab.com") {
		return result, nil
	}
	path := "users"
	params := url.Values{"per_page": {"30"}}
	if repo != "" {
		if !validPipelineRepo(repo) {
			return result, errors.New("Invalid GitLab repository")
		}
		path = endpoint(repo) + path
	} else if query == "" {
		params.Set("active", "true")
	}
	if query != "" {
		params.Set("search", query)
	}
	data, err := Run(ctx, "api", path+"?"+params.Encode())
	if err != nil {
		return result, err
	}
	var people []participant
	if err := json.Unmarshal(data, &people); err != nil {
		return result, err
	}
	for _, person := range people {
		if person.Username != "" {
			result.Users = append(result.Users, UserSuggestion{Username: person.Username, Name: person.Name, AvatarURL: person.AvatarURL})
		}
	}
	return result, nil
}
