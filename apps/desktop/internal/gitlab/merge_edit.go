package gitlab

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
)

type ReviewDetail struct {
	github.Review
	Settings MergeSettings `json:"mergeSettings"`
}

type MergeSettings struct {
	Title              string `json:"title"`
	State              string `json:"state"`
	Draft              bool   `json:"draft"`
	Updated            string `json:"updated"`
	MilestoneID        int64  `json:"milestoneId"`
	MergeAfter         string `json:"mergeAfter"`
	Squash             bool   `json:"squash"`
	RemoveSourceBranch bool   `json:"removeSourceBranch"`
	ForceRemove        bool   `json:"forceRemove"`
	AllowCollaboration bool   `json:"allowCollaboration"`
	DiscussionLocked   bool   `json:"discussionLocked"`
	BaseSHA            string `json:"baseSha"`
	StartSHA           string `json:"startSha"`
}

type MergeEdit struct {
	Updated            string  `json:"updated"`
	StateEvent         string  `json:"stateEvent"`
	Title              *string `json:"title"`
	Description        *string `json:"description"`
	Draft              *bool   `json:"draft"`
	Target             *string `json:"targetBranch"`
	MilestoneID        *int64  `json:"milestoneId"`
	MergeAfter         *string `json:"mergeAfter"`
	Squash             *bool   `json:"squash"`
	RemoveSourceBranch *bool   `json:"removeSourceBranch"`
	AllowCollaboration *bool   `json:"allowCollaboration"`
	DiscussionLocked   *bool   `json:"discussionLocked"`
}

type LinePosition struct {
	BaseSHA  string `json:"baseSha"`
	StartSHA string `json:"startSha"`
	OldPath  string `json:"oldPath"`
	NewPath  string `json:"newPath"`
	OldLine  int    `json:"oldLine"`
	NewLine  int    `json:"newLine"`
}

var draftPrefix = regexp.MustCompile(`(?i)^(?:(?:\[(?:draft|wip)\]|\((?:draft|wip)\)|(?:draft|wip):)\s*)+`)
var errMRChanged = errors.New("The merge request changed. Refresh and check the new revision.")

func (mr mergeRequest) settings() MergeSettings {
	s := MergeSettings{Title: strings.TrimSpace(draftPrefix.ReplaceAllString(mr.Title, "")), State: mr.State,
		Draft: mr.Draft || mr.WIP || draftPrefix.MatchString(mr.Title), Updated: mr.Updated,
		MergeAfter: mr.MergeAfter, Squash: mr.Squash, RemoveSourceBranch: mr.RemoveSourceBranch || mr.ForceRemove,
		ForceRemove: mr.ForceRemove, AllowCollaboration: mr.AllowCollaboration, DiscussionLocked: mr.DiscussionLocked,
		BaseSHA: mr.DiffRefs.Base, StartSHA: mr.DiffRefs.Start}
	if mr.Milestone != nil {
		s.MilestoneID = mr.Milestone.ID
	}
	return s
}

func (edit MergeEdit) fields(mr mergeRequest) (map[string]any, error) {
	s := mr.settings()
	if edit.Updated != s.Updated {
		return nil, errMRChanged
	}
	fields := map[string]any{}
	if edit.StateEvent != "" {
		if !(s.State == "opened" && edit.StateEvent == "close" || s.State == "closed" && edit.StateEvent == "reopen") {
			return nil, errMRChanged
		}
		fields["state_event"] = edit.StateEvent
	}
	if edit.Title != nil || edit.Draft != nil {
		name := s.Title
		if edit.Title != nil {
			name = strings.TrimSpace(draftPrefix.ReplaceAllString(strings.TrimSpace(*edit.Title), ""))
		}
		if name == "" || strings.ContainsAny(name, "\r\n\x00") {
			return nil, errors.New("Enter a merge request title")
		}
		draft := s.Draft
		if edit.Draft != nil {
			draft = *edit.Draft
		}
		if draft {
			name = "Draft: " + name
		}
		if utf8.RuneCountInString(name) > 255 {
			return nil, errors.New("The title must fit in 255 characters including the draft prefix")
		}
		fields["title"] = name
	}
	if edit.Description != nil {
		if utf8.RuneCountInString(*edit.Description) > 1048576 {
			return nil, errors.New("The description is too long")
		}
		fields["description"] = *edit.Description
	}
	if (fields["title"] != nil || edit.Description != nil) && mr.LockVersion != nil {
		fields["lock_version"] = *mr.LockVersion
	}
	if edit.Target != nil {
		target := strings.TrimSpace(*edit.Target)
		if target == "" || strings.ContainsAny(target, "\r\n\x00") || target == mr.Branch && mr.SourceProjectID == mr.TargetProjectID {
			return nil, errors.New("Choose a different target branch")
		}
		fields["target_branch"] = target
	}
	if edit.Squash != nil {
		fields["squash"] = *edit.Squash
	}
	if edit.RemoveSourceBranch != nil {
		if mr.ForceRemove && !*edit.RemoveSourceBranch {
			return nil, errors.New("Project settings require source branch removal")
		}
		fields["remove_source_branch"] = *edit.RemoveSourceBranch
	}
	if edit.AllowCollaboration != nil {
		if mr.SourceProjectID == 0 || mr.TargetProjectID == 0 || mr.SourceProjectID == mr.TargetProjectID {
			return nil, errors.New("Collaboration is only available for forks")
		}
		fields["allow_collaboration"] = *edit.AllowCollaboration
	}
	if edit.MergeAfter != nil {
		if *edit.MergeAfter == "" {
			fields["merge_after"] = nil
		} else {
			date, err := time.Parse(time.RFC3339, *edit.MergeAfter)
			if err != nil {
				return nil, errors.New("Choose a valid merge date")
			}
			fields["merge_after"] = date.UTC().Format(time.RFC3339)
		}
	}
	if s.State != "opened" && (edit.Draft != nil || edit.Target != nil || edit.Squash != nil || edit.RemoveSourceBranch != nil || edit.AllowCollaboration != nil || edit.MergeAfter != nil) {
		return nil, errMRChanged
	}
	if edit.MilestoneID != nil {
		if *edit.MilestoneID < 0 {
			return nil, errors.New("Invalid milestone")
		}
		fields["milestone_id"] = *edit.MilestoneID
	}
	if edit.DiscussionLocked != nil {
		fields["discussion_locked"] = *edit.DiscussionLocked
	}
	if len(fields) == 0 {
		return nil, errors.New("No changes to save")
	}
	return fields, nil
}

func EditMergeRequest(ctx context.Context, repo string, iid int, sha string, edit MergeEdit) error {
	host := Host(ctx)
	release, err := beginMRMutation(ctx, host, repo, iid, "edit")
	if err != nil {
		return err
	}
	defer release()
	info, err := loadMergeRequest(ctx, "", repo, iid, host)
	if err != nil {
		return err
	}
	if !validSHA(sha) || info.MR.SHA != sha {
		return errMRChanged
	}
	fields, err := edit.fields(info.MR)
	if err != nil {
		return err
	}
	reply, err := sendJSON(ctx, http.MethodPut, itemPath(repo, iid, true), fields)
	if err != nil {
		return err
	}
	var saved mergeRequest
	if json.Unmarshal(reply, &saved) != nil || saved.IID != iid || edit.Draft != nil && saved.settings().Draft != *edit.Draft ||
		edit.StateEvent == "close" && saved.State != "closed" || edit.StateEvent == "reopen" && saved.State != "opened" {
		return errors.New("GitLab did not confirm the changes. Refresh the merge request.")
	}
	return nil
}

func CommentOnLine(ctx context.Context, repo string, iid int, sha string, p LinePosition, text string) error {
	text = strings.TrimSpace(text)
	if text == "" || p.NewPath == "" || p.OldPath == "" || p.NewLine < 0 || p.OldLine < 0 || p.OldLine+p.NewLine == 0 ||
		strings.ContainsAny(p.OldPath+p.NewPath, "\x00\n\r") {
		return errors.New("Select a line and write a comment")
	}
	if !validSHA(sha) || !validSHA(p.BaseSHA) || !validSHA(p.StartSHA) {
		return errMRChanged
	}
	host := Host(ctx)
	release, err := beginMRMutation(ctx, host, repo, iid, "inline")
	if err != nil {
		return err
	}
	defer release()
	info, err := loadMergeRequest(ctx, "", repo, iid, host)
	if err != nil {
		return err
	}
	mr := info.MR
	if mr.SHA != sha || mr.DiffRefs.Head != sha || mr.DiffRefs.Start != p.StartSHA || mr.DiffRefs.Base != p.BaseSHA || mr.State != "opened" {
		return errMRChanged
	}
	position := map[string]any{"position_type": "text", "base_sha": p.BaseSHA, "start_sha": p.StartSHA, "head_sha": sha, "new_path": p.NewPath, "old_path": p.OldPath}
	if p.OldLine > 0 {
		position["old_line"] = p.OldLine
	}
	if p.NewLine > 0 {
		position["new_line"] = p.NewLine
	}
	data, err := sendJSON(ctx, http.MethodPost, itemPath(repo, iid, true)+"/discussions", map[string]any{"body": text, "position": position})
	if err != nil {
		return err
	}
	var saved struct {
		ID    string
		Notes []struct{ ID int64 }
	}
	if json.Unmarshal(data, &saved) != nil || saved.ID == "" || len(saved.Notes) == 0 || saved.Notes[0].ID == 0 {
		return errors.New("GitLab did not confirm the discussion. Refresh the merge request.")
	}
	return nil
}

func ExpandedFile(ctx context.Context, repo string, iid int, sha, path string) (string, error) {
	if !validPipelineRepo(repo) || iid < 1 || !validSHA(sha) || path == "" {
		return "", errors.New("Invalid file or revision")
	}
	data, err := Run(ctx, "api", itemPath(repo, iid, true)+"/changes?access_raw_diffs=true")
	if err != nil {
		return "", err
	}
	var diff struct {
		IID     int
		SHA     string
		Changes []struct {
			Path string `json:"new_path"`
			Diff string
		}
	}
	if err = json.Unmarshal(data, &diff); err != nil {
		return "", err
	}
	if diff.IID != iid || diff.SHA != sha {
		return "", errMRChanged
	}
	for _, f := range diff.Changes {
		if f.Path == path && f.Diff != "" {
			return f.Diff, nil
		}
	}
	return "", errors.New("GitLab did not return a text diff for this file")
}
