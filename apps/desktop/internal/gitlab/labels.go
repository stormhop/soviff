package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

const LabelsPageSize = 100

type MergeRequestLabel struct {
	Name        string  `json:"name"`
	Color       string  `json:"color"`
	Description *string `json:"description,omitempty"`
}

type MergeRequestLabelsPage struct {
	Labels  []MergeRequestLabel `json:"labels"`
	HasMore bool                `json:"hasMore"`
}

type LabelChanges struct {
	Add    []string `json:"add"`
	Remove []string `json:"remove"`
}

func mapMergeRequestLabel(label inboxLabel) MergeRequestLabel {
	color := strings.TrimSpace(label.Color)
	if len(color) == 7 && color[0] == '#' {
		color = color[1:]
	}
	if len(color) != 6 || strings.Trim(color, "0123456789abcdefABCDEF") != "" {
		color = ""
	}
	return MergeRequestLabel{Name: label.Name, Color: color, Description: label.Description}
}

func MergeRequestLabels(ctx context.Context, repo string, iid, page int, search, host string) (MergeRequestLabelsPage, error) {
	if page < 1 {
		return MergeRequestLabelsPage{}, errors.New("Invalid merge request label page")
	}
	if _, err := loadMergeRequest(ctx, "", repo, iid, host); err != nil {
		return MergeRequestLabelsPage{}, err
	}
	return projectLabels(ctx, repo, page, search)
}

func projectLabels(ctx context.Context, repo string, page int, search string) (MergeRequestLabelsPage, error) {
	query := url.Values{
		"include_ancestor_groups": {"true"},
		"per_page":                {strconv.Itoa(LabelsPageSize)},
		"page":                    {strconv.Itoa(page)},
	}
	if search != "" {
		query.Set("search", search)
	}
	raw, err := Run(ctx, "api", endpoint(repo)+"labels?"+query.Encode())
	if err != nil {
		return MergeRequestLabelsPage{}, err
	}
	var labels []inboxLabel
	if err := json.Unmarshal(raw, &labels); err != nil {
		return MergeRequestLabelsPage{}, err
	}
	result := MergeRequestLabelsPage{
		Labels:  make([]MergeRequestLabel, 0, len(labels)),
		HasMore: len(labels) == LabelsPageSize,
	}
	for _, label := range labels {
		if label.Name != "" {
			result.Labels = append(result.Labels, mapMergeRequestLabel(label))
		}
	}
	return result, nil
}

func validateLabelChanges(changes LabelChanges) error {
	seen := make(map[string]bool, len(changes.Add)+len(changes.Remove))
	for _, name := range slices.Concat(changes.Add, changes.Remove) {
		if strings.TrimSpace(name) != name || name == "" || strings.ContainsAny(name, ",\r\n\x00") {
			return errors.New("Invalid merge request label name")
		}
		if seen[name] {
			return errors.New("Duplicate or conflicting merge request label change")
		}
		seen[name] = true
	}
	return nil
}

func existingMergeRequestLabel(ctx context.Context, repo, name string) (bool, error) {
	seen := make(map[string]bool)
	for page := 1; ; page++ {
		result, err := projectLabels(ctx, repo, page, name)
		if err != nil {
			return false, err
		}
		before := len(seen)
		for _, label := range result.Labels {
			if label.Name == name {
				return true, nil
			}
			seen[label.Name] = true
		}
		if !result.HasMore {
			return false, nil
		}
		if len(seen) == before {
			return false, errors.New("GitLab returned a repeated page of labels")
		}
	}
}

func UpdateMergeRequestLabels(ctx context.Context, repo string, iid int, changes LabelChanges, host string) ([]string, error) {
	if !validPipelineRepo(repo) || iid < 1 {
		return nil, errors.New("Invalid merge request")
	}
	if err := validateLabelChanges(changes); err != nil {
		return nil, err
	}
	release, err := beginMRMutation(ctx, host, repo, iid, "labels")
	if err != nil {
		return nil, err
	}
	defer release()
	current, err := loadMergeRequest(ctx, "", repo, iid, host)
	if err != nil {
		return nil, err
	}
	if len(changes.Add)+len(changes.Remove) == 0 {
		return labelNames(current.MR.Labels), nil
	}
	for _, name := range changes.Add {
		found, err := existingMergeRequestLabel(ctx, repo, name)
		if err != nil {
			return nil, err
		}
		if !found {
			return nil, errors.New("Merge request label does not exist: " + name)
		}
	}
	path := endpoint(repo) + "merge_requests/" + strconv.Itoa(iid)
	args := []string{"api", "-X", "PUT", path}
	if len(changes.Add) > 0 {
		args = append(args, "-f", "add_labels="+strings.Join(changes.Add, ","))
	}
	if len(changes.Remove) > 0 {
		args = append(args, "-f", "remove_labels="+strings.Join(changes.Remove, ","))
	}
	raw, err := Run(ctx, args...)
	if err != nil {
		return nil, err
	}
	var response struct {
		IID    int          `json:"iid"`
		Labels []inboxLabel `json:"labels"`
	}
	if err := json.Unmarshal(raw, &response); err != nil {
		return nil, err
	}
	if response.IID != iid || response.Labels == nil {
		return nil, errors.New("GitLab returned incomplete merge request labels")
	}
	return labelNames(response.Labels), nil
}

func labelNames(labels []inboxLabel) []string {
	names := make([]string, 0, len(labels))
	for _, label := range labels {
		if label.Name != "" {
			names = append(names, label.Name)
		}
	}
	return names
}
