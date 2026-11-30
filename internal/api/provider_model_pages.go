package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

func discoverAPIModelPages(parent context.Context, p Provider, key string) (ProviderCheck, error) {
	if key == "" && !loopbackProvider(p) {
		return ProviderCheck{Detail: "Enter an API key, configure its environment variable, or use a keyless localhost-compatible server.", Models: []string{}}, nil
	}
	endpoint, err := providerModelsURL(p.BaseURL)
	if err != nil {
		return ProviderCheck{}, err
	}
	ctx, cancel := context.WithTimeout(parent, 10*time.Second)
	defer cancel()
	client := &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
		return errors.New("Provider API redirects are disabled. Enter the final API base URL.")
	}}
	models := []string{}
	seen := map[string]bool{}
	seenCursor := map[string]bool{}
	after := ""
	for page := 0; page < 20; page++ {
		u, _ := url.Parse(endpoint)
		if after != "" {
			query := u.Query()
			if p.Kind == "anthropic" {
				query.Set("after_id", after)
			} else {
				query.Set("after", after)
			}
			u.RawQuery = query.Encode()
		}
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
		if err != nil {
			return ProviderCheck{}, errors.New("Provider API base URL is invalid")
		}
		if key != "" {
			if p.Kind == "anthropic" {
				request.Header.Set("x-api-key", key)
				request.Header.Set("anthropic-version", "2023-06-01")
			} else {
				request.Header.Set("Authorization", "Bearer "+key)
			}
		}
		response, err := client.Do(request)
		if err != nil {
			if parent.Err() != nil {
				return ProviderCheck{Detail: "Model discovery was cancelled.", Models: []string{}}, nil
			}
			return ProviderCheck{Detail: safeProviderError(err.Error(), key), Models: []string{}}, nil
		}
		limit := providerErrorLimit
		if response.StatusCode >= 200 && response.StatusCode < 300 {
			limit = providerModelsLimit
		}
		body, err := io.ReadAll(io.LimitReader(response.Body, int64(limit)+1))
		response.Body.Close()
		if err != nil {
			return ProviderCheck{Detail: safeProviderError(err.Error(), key), Models: []string{}}, nil
		}
		if len(body) > limit {
			if response.StatusCode >= 200 && response.StatusCode < 300 {
				return ProviderCheck{Detail: "Provider returned more than 8 MB from its model list.", Models: []string{}}, nil
			}
			return ProviderCheck{Detail: fmt.Sprintf("Provider returned an error body larger than %d KB.", providerErrorLimit/1024), Models: []string{}}, nil
		}
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			return ProviderCheck{Detail: fmt.Sprintf("Provider returned HTTP %d: %s", response.StatusCode, providerErrorMessage(body, key)), Models: []string{}}, nil
		}
		var result struct {
			Data       []json.RawMessage `json:"data"`
			Models     []json.RawMessage `json:"models"`
			HasMore    bool              `json:"has_more"`
			LastID     string            `json:"last_id"`
			NextCursor string            `json:"next_cursor"`
			NextPage   string            `json:"next_page"`
		}
		if json.Unmarshal(body, &result) != nil {
			return ProviderCheck{Detail: "Connection succeeded, but the model list was not valid JSON.", Models: []string{}}, nil
		}
		for _, raw := range append(result.Data, result.Models...) {
			var entry struct {
				ID   string `json:"id"`
				Slug string `json:"slug"`
			}
			if json.Unmarshal(raw, &entry) != nil {
				var value string
				if json.Unmarshal(raw, &value) == nil {
					entry.ID = value
				}
			}
			model := strings.TrimSpace(entry.ID)
			if model == "" {
				model = strings.TrimSpace(entry.Slug)
			}
			if key != "" {
				model = strings.ReplaceAll(model, key, "[redacted]")
			}
			if model != "" && !seen[model] {
				models = append(models, model)
				seen[model] = true
			}
		}
		next := result.NextCursor
		if next == "" {
			next = result.LastID
		}
		if next == "" {
			next = result.NextPage
		}
		if !result.HasMore || next == "" || seenCursor[next] {
			break
		}
		seenCursor[next] = true
		after = next
		if page == 19 {
			return ProviderCheck{Detail: "Provider model list exceeded the 20 page discovery limit.", Models: models}, nil
		}
	}
	detail := "Connected to " + p.Name
	if len(models) == 0 {
		detail += ". The server did not return any model IDs."
	} else {
		detail += fmt.Sprintf(". Found %d models.", len(models))
	}
	return ProviderCheck{OK: true, Detail: detail, Models: models}, nil
}
