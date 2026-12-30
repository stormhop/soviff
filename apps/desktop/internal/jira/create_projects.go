package jira

import (
	"context"
	"net/http"
	"strconv"
	"sync/atomic"
	"time"
)

const createChecks = 8

func (c Client) creatableOnCloud(ctx context.Context) ([]string, error) {
	keys := []string{}
	for {
		var res struct {
			Values []struct{ Key string }
			Total  int
			IsLast bool
		}
		if err := c.Request(ctx, http.MethodGet, c.apiPrefix()+"/project/search?action=create&maxResults=100&startAt="+strconv.Itoa(len(keys)), nil, &res); err != nil {
			return nil, err
		}
		for _, project := range res.Values {
			keys = append(keys, project.Key)
		}
		if res.IsLast || len(res.Values) == 0 || len(keys) >= res.Total {
			return keys, nil
		}
	}
}

func (c Client) CreatableProjects(ctx context.Context) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	if c.AuthType != "server" {
		return c.creatableOnCloud(ctx)
	}
	var meta struct {
		Projects []struct{ Key string } `json:"projects"`
	}
	if err := c.Request(ctx, http.MethodGet, c.apiPrefix()+"/issue/createmeta", nil, &meta); err == nil {
		keys := []string{}
		for _, project := range meta.Projects {
			keys = append(keys, project.Key)
		}
		return keys, nil
	}
	projects, err := c.ListProjects(ctx, "", "")
	if err != nil {
		return nil, err
	}
	denied := make([]bool, len(projects))
	var failed atomic.Int32
	var last atomic.Value
	if err := parallel(ctx, len(projects), createChecks, func(ctx context.Context, i int) error {
		blocked, err := c.createDenied(ctx, projects[i].Key)
		if err != nil {
			failed.Add(1)
			last.Store(errorValue{err})
		}
		denied[i] = blocked
		return ctx.Err()
	}); err != nil {
		return nil, err
	}
	if len(projects) > 0 && int(failed.Load()) == len(projects) {
		return nil, last.Load().(errorValue).error
	}
	keys := []string{}
	for i, project := range projects {
		if !denied[i] {
			keys = append(keys, project.Key)
		}
	}
	return keys, nil
}

type errorValue struct{ error }
