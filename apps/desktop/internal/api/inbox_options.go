package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strings"
	"sync"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"github.com/stormhop/soviff/apps/desktop/internal/gitlab"
)

type filterOption struct {
	ID     int64  `json:"id,omitempty"`
	Number int64  `json:"number,omitempty"`
	Name   string `json:"name"`
	Color  string `json:"color,omitempty"`
}

func (a *API) inboxRepositories(s hostedAccounts, r Request) ([]string, map[string]string, error) {
	var repos []string
	byRepo := map[string]string{}
	for _, id := range r.ProjectIDs {
		path, err := a.hostedProjectRepository(s, r.Provider, id)
		if errors.Is(err, errHostedHost) {
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		if byRepo[path] == "" {
			byRepo[path] = id
			repos = append(repos, path)
		}
	}
	return repos, byRepo, nil
}

func filterOptions(ctx context.Context, repos []string, lab bool, field, search string) ([]filterOption, error) {
	resource, params := "", url.Values{"per_page": {"100"}}
	switch field {
	case "labels":
		resource = "labels"
		params.Set("include_ancestor_groups", "true")
	case "milestone":
		resource = "milestones"
		params.Set("state", map[bool]string{true: "active", false: "open"}[lab])
		params.Set("include_ancestors", "true")
	case "sourceBranch", "targetBranch":
		resource = "branches"
		if lab {
			resource = "repository/branches"
		}
		params.Set("per_page", "30")
	default:
		return nil, errors.New("Unknown filter")
	}
	if search != "" && lab {
		params.Set("search", search)
	}
	if resource == "branches" {
		options := []filterOption{}
		for _, repo := range repos {
			names, err := github.SearchBranches(ctx, repo, search)
			if err != nil {
				return nil, err
			}
			for _, name := range names {
				if !slices.ContainsFunc(options, func(o filterOption) bool { return o.Name == name }) {
					options = append(options, filterOption{Name: name})
				}
			}
		}
		return options, nil
	}
	results, failures := make([][]filterOption, len(repos)), make([]error, len(repos))
	slots := make(chan struct{}, 8)
	var wait sync.WaitGroup
	for i, repo := range repos {
		wait.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			var raw []byte
			var err error
			if lab {
				raw, err = gitlab.Run(ctx, "api", "projects/"+url.PathEscape(repo)+"/"+resource+"?"+params.Encode())
			} else {
				raw, err = github.Run(ctx, "", "api", "repos/"+repo+"/"+resource+"?"+params.Encode())
			}
			var rows []struct {
				ID, Number         int64
				Name, Title, Color string
			}
			if err == nil {
				err = json.Unmarshal(raw, &rows)
			}
			failures[i] = err
			for _, row := range rows {
				results[i] = append(results[i], filterOption{ID: row.ID, Number: row.Number, Name: row.Name + row.Title, Color: strings.TrimPrefix(row.Color, "#")})
			}
		})
	}
	wait.Wait()
	options := slices.Concat(results...)
	if len(options) == 0 {
		return []filterOption{}, errors.Join(failures...)
	}
	options = slices.DeleteFunc(options, func(o filterOption) bool {
		return o.Name == "" || !strings.Contains(strings.ToLower(o.Name), strings.ToLower(search))
	})
	slices.SortStableFunc(options, func(a, b filterOption) int {
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	return slices.CompactFunc(options, func(a, b filterOption) bool { return a.Name == b.Name }), nil
}
