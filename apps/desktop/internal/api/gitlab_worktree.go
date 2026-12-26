package api

import (
	"context"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const gitLabWorktree = "gitlab-mr"

var errGitLabBranchBusy = errors.New("The merge request branch is already checked out. Check hidden or archived workspaces.")

func checkGitLabWorktreeOrigin(dir string, item *model.WorkspaceAttachment) error {
	if item == nil || item.Provider != "gitlab" || item.Type != "merge_requests" || item.Number < 1 {
		return errors.New("Select a GitLab merge request")
	}
	u, err := url.Parse(item.URL)
	host, repo := remoteRepository(dir)
	if err != nil || host == "" || repo == "" || u.Scheme != "https" || u.User != nil || !strings.EqualFold(host, u.Host) ||
		strings.TrimSuffix(u.Path, "/") != "/"+repo+"/-/merge_requests/"+strconv.Itoa(item.Number) {
		return errors.New("The project origin does not match this merge request")
	}
	return nil
}

func gitLabWorktreeSource(dir string, item *model.WorkspaceAttachment, branch, revision string) (bool, string, error) {
	if err := checkGitLabWorktreeOrigin(dir, item); err != nil {
		return false, "", err
	}
	if branch == "" || strings.HasPrefix(branch, "-") {
		return false, "", errors.New("The merge request has no source branch")
	}
	if revision != "" && (len(revision) != 40 && len(revision) != 64 || !commitHash.MatchString(revision)) {
		return false, "", errors.New("Invalid merge request revision")
	}
	if _, err := git(dir, "show-ref", "--verify", "--quiet", "refs/heads/"+branch); err == nil {
		return true, "", nil
	}
	if revision != "" {
		return false, revision, nil
	}
	if hash, err := commitRef(dir, "refs/remotes/origin/"+branch); err == nil {
		return false, hash, nil
	}
	return false, "", errors.New("Refresh the merge request to load its revision")
}

func prepareGitLabWorktree(ctx context.Context, dir string, w model.Workspace) error {
	if len(w.LinkedItems) != 1 {
		return errors.New("Select a GitLab merge request")
	}
	item := w.LinkedItems[0]
	if err := checkGitLabWorktreeOrigin(dir, &item); err != nil {
		return err
	}
	if w.PreserveBranchOnDelete {
		return nil
	}
	if head, err := commitRef(dir, w.BaseRef); err == nil && head == w.BaseRef {
		return nil
	}
	ref := "refs/merge-requests/" + strconv.Itoa(item.Number) + "/head"
	if _, err := gitCommand(ctx, 2*time.Minute, dir, nil, networkGitExtraEnv(ctx, dir), "fetch", "--no-write-fetch-head", "--no-tags", "--no-recurse-submodules", "--refmap=", "--", "origin", ref); err != nil {
		return friendlyRemoteError(err)
	}
	if head, err := commitRef(dir, w.BaseRef); err != nil || head != w.BaseRef {
		return errors.New("The merge request changed. Refresh and check the new revision.")
	}
	return nil
}
