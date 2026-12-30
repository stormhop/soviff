package gitlab

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/github"
	"golang.org/x/sync/errgroup"
)

type approvalState struct {
	ApprovedBy []struct {
		User participant
	} `json:"approved_by"`
	CanApprove     bool `json:"user_can_approve"`
	Approved       bool `json:"user_has_approved"`
	Remaining      *int `json:"approvals_left"`
	Password       bool `json:"require_password_to_approve"`
	Reauthenticate bool `json:"require_reauthentication_to_approve"`
}

const reviewNotePages = 10

func approvalStatus(ctx context.Context, repo string, iid int) (*approvalState, error) {
	data, err := Run(ctx, "api", endpoint(repo)+"merge_requests/"+strconv.Itoa(iid)+"/approvals")
	if err != nil {
		return nil, err
	}
	var state approvalState
	if err := json.Unmarshal(data, &state); err != nil {
		return nil, err
	}
	return &state, nil
}

func (state approvalState) action(mr mergeRequest) *github.ReviewApproval {
	canAct := mr.State == "opened" && validSHA(mr.SHA) && mr.DetailedMergeStatus != "checking" && mr.DetailedMergeStatus != "approvals_syncing"
	return &github.ReviewApproval{
		SHA: mr.SHA, Remaining: state.Remaining, Approved: state.Approved,
		Allowed:        canAct && (state.Approved || state.CanApprove),
		Reauthenticate: !state.Approved && (state.Password || state.Reauthenticate),
	}
}

func InboxReview(ctx context.Context, repo string, iid int) (ReviewDetail, error) {
	group, ctx := errgroup.WithContext(ctx)
	var mr mergeRequest
	var state *approvalState
	review := github.Review{Number: iid, Comments: []github.Comment{}, Checks: []github.Check{}}
	group.Go(func() error {
		info, err := loadMergeRequest(ctx, "", repo, iid, Host(ctx))
		mr = info.MR
		return err
	})
	group.Go(func() error {
		state, _ = approvalStatus(ctx, repo, iid)
		return nil
	})
	group.Go(func() error { return InboxDiscussions(ctx, repo, &review) })
	var notes map[string]noteDetail
	var me string
	group.Go(func() error {
		var err error
		if notes, me, err = noteDetails(ctx, repo, "mergeRequest", iid, reviewNotePages, true); err != nil && ctx.Err() == nil {
			notes, me, _ = noteDetails(ctx, repo, "mergeRequest", iid, reviewNotePages, false)
		}
		return nil
	})
	if err := group.Wait(); err != nil {
		return ReviewDetail{}, err
	}
	addNoteDetails(review.Comments, mr.URL, notes, me)
	item := mr.task(repo, "!", "MR")
	item.HeadSHA = mr.SHA
	item.Fork = mr.TargetProjectID > 0 && mr.SourceProjectID != mr.TargetProjectID
	review.Title, review.URL, review.State, review.IsDraft = mr.Title, mr.URL, item.State, mr.Draft || mr.WIP
	review.Branch, review.Reviewers, review.Item = mr.Branch, item.Reviewers, &item
	if state != nil {
		review.Approval = state.action(mr)
		for _, user := range state.ApprovedBy {
			if user.User.Username == "" {
				continue
			}
			review.ApprovedBy = append(review.ApprovedBy, user.User.Username)
			user.User.addTo(&item)
		}
		review.Approvals = len(review.ApprovedBy)
	}
	return ReviewDetail{Review: review, Settings: mr.settings()}, nil
}

func ChangeApproval(ctx context.Context, repo string, iid int, action, sha string) error {
	if (action != "approve" && action != "unapprove") || !validSHA(sha) {
		return errors.New("Select a merge request and refresh its revision")
	}
	host := Host(ctx)
	release, err := beginMRMutation(ctx, host, repo, iid, "approval")
	if err != nil {
		return err
	}
	defer release()
	info, err := loadMergeRequest(ctx, "", repo, iid, host)
	if err != nil {
		return err
	}
	if info.MR.SHA != sha {
		return errors.New("The merge request changed. Refresh and check the new revision.")
	}
	state, err := approvalStatus(ctx, repo, iid)
	if err != nil {
		return err
	}
	change := state.action(info.MR)
	if !change.Allowed || change.Reauthenticate || change.Approved != (action == "unapprove") {
		return errors.New("Approval is unavailable. Check your permissions and the latest review in GitLab.")
	}
	args := []string{"api", "-X", "POST", endpoint(repo) + "merge_requests/" + strconv.Itoa(iid) + "/" + action}
	if action == "approve" {
		args = append(args, "-f", "sha="+sha)
	}
	_, err = Run(ctx, args...)
	return err
}

func validSHA(value string) bool {
	if len(value) != 40 && len(value) != 64 {
		return false
	}
	_, err := hex.DecodeString(value)
	return err == nil
}

type MergeOptions struct {
	Updated             string `json:"updated"`
	RemoveSourceBranch  *bool  `json:"removeSourceBranch"`
	MergeCommitMessage  string `json:"mergeCommitMessage"`
	SquashCommitMessage string `json:"squashCommitMessage"`
}

func Merge(ctx context.Context, repo string, iid int, method, sha, target string, options MergeOptions) error {
	if !validSHA(sha) || target == "" || method != "merge" && method != "squash" {
		return errors.New("Select a merge request and refresh its revision")
	}
	host := Host(ctx)
	release, err := beginMRMutation(ctx, host, repo, iid, "merge")
	if err != nil {
		return err
	}
	defer release()
	info, err := loadMergeRequest(ctx, "", repo, iid, host)
	if err != nil {
		return err
	}
	mr := info.MR
	if mr.SHA != sha || mr.Target != target || options.Updated != "" && options.Updated != mr.Updated {
		return errMRChanged
	}
	if mr.State != "opened" || mr.settings().Draft || mr.Conflicts || !mr.User.CanMerge || mr.AutoMerge || mr.DetailedMergeStatus != "mergeable" {
		return errors.New("Merge blocked")
	}
	fields := map[string]any{"sha": sha, "squash": method == "squash"}
	if options.RemoveSourceBranch != nil {
		if !*options.RemoveSourceBranch && mr.ForceRemove {
			return errors.New("Project settings require source branch removal")
		}
		fields["should_remove_source_branch"] = *options.RemoveSourceBranch
	}
	if message := strings.TrimSpace(options.MergeCommitMessage); message != "" {
		fields["merge_commit_message"] = message
	}
	if message := strings.TrimSpace(options.SquashCommitMessage); method == "squash" && message != "" {
		fields["squash_commit_message"] = message
	}
	raw, err := sendJSON(ctx, http.MethodPut, itemPath(repo, iid, true)+"/merge", fields)
	if err != nil {
		return err
	}
	var saved struct {
		IID   int
		State string
		Error string `json:"merge_error"`
	}
	if err = json.Unmarshal(raw, &saved); err != nil {
		return err
	}
	if saved.IID != iid || saved.Error != "" || saved.State != "merged" && saved.State != "opened" {
		return errors.New("GitLab did not confirm the merge")
	}
	return nil
}
