package gitlab

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"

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

func InboxReview(ctx context.Context, repo string, iid int) (github.Review, error) {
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
	if err := group.Wait(); err != nil {
		return github.Review{}, err
	}
	item := mr.task(repo, "!", "MR")
	item.HeadSHA = mr.SHA
	item.Fork = mr.TargetProjectID > 0 && mr.SourceProjectID != mr.TargetProjectID
	review.Title, review.URL, review.State, review.IsDraft = mr.Title, mr.URL, item.State, mr.Draft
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
	return review, nil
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
