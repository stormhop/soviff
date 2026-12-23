package api

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"
)

func branchConfig(raw, branch string) (remote, merge, preferred string) {
	config := map[string]string{}
	for entry := range strings.SplitSeq(raw, "\x00") {
		key, value, _ := strings.Cut(entry, "\n")
		config[key] = value
	}
	prefix := "branch." + branch + "."
	remote = config[prefix+"remote"]
	if remote != "" {
		merge = strings.TrimPrefix(config[prefix+"merge"], "refs/heads/")
	}
	preferred = config[prefix+"pushremote"]
	if preferred == "" {
		preferred = config["remote.pushdefault"]
	}
	if preferred == "" {
		preferred = remote
	}
	return
}

func remoteURLs(ctx context.Context, repo, remote string, options ...string) (string, error) {
	args := append([]string{"remote", "get-url"}, options...)
	out, err := gitWithContext(ctx, 15*time.Second, repo, append(args, "--", remote)...)
	if err != nil || strings.TrimSuffix(out, "\n") != remote {
		return out, err
	}
	for _, key := range []string{"url", "pushurl"} {
		configured, _ := gitWithContext(ctx, 15*time.Second, repo, "config", "--get-all", "remote."+remote+"."+key)
		if strings.TrimSpace(configured) != "" {
			return out, nil
		}
	}
	return "", nil
}

func remoteFetchURL(ctx context.Context, repo, remote string) (string, error) {
	out, err := remoteURLs(ctx, repo, remote)
	if err != nil {
		return "", err
	}
	return displayRemote(strings.TrimSuffix(out, "\n")), nil
}

func verifyFetchURL(ctx context.Context, repo, remote, expected string) error {
	current, err := remoteFetchURL(ctx, repo, remote)
	if err != nil || current == "" || current != expected {
		return errors.New("The remote URL changed. Refresh and try again")
	}
	return nil
}

func fetchRemoteBranch(ctx context.Context, repo, remote, branch string) error {
	ref := "+refs/heads/" + branch + ":refs/remotes/" + remote + "/" + branch
	_, err := gitCommand(ctx, 2*time.Minute, repo, nil, networkGitExtraEnv(ctx, repo),
		"fetch", "--no-tags", "--no-recurse-submodules", "--refmap=", "--", remote, ref)
	if err != nil && strings.Contains(err.Error(), "couldn't find remote ref") {
		return errors.New("Remote branch is unavailable. Fetch and try again")
	}
	return friendlyRemoteError(err)
}

func verifyBranchTarget(ctx context.Context, repo string, before checkoutVersion, action GitAction, tracking bool) error {
	raw, err := gitWithContext(ctx, 15*time.Second, repo, "config", "--null", "--list")
	if err != nil {
		return err
	}
	remote, branch, _ := branchConfig(raw, before.Branch)
	if tracking {
		if branch != "" || remote != "" && remote != action.Remote || action.Destination != before.Branch {
			return errors.New("The upstream branch changed. Refresh and try again")
		}
	} else if action.Remote != remote || action.Destination != branch || branch == "" {
		return errors.New("The upstream branch changed. Refresh and try again")
	}
	if action.Remote == "." && !tracking {
		return nil
	}
	if action.Remote == "" || strings.HasPrefix(action.Remote, "-") {
		return errors.New("Choose a configured Git remote")
	}
	if action.RemoteURL != "" || tracking {
		if err := verifyFetchURL(ctx, repo, action.Remote, action.RemoteURL); err != nil {
			return err
		}
	}
	if action.ExpectedRemoteURLs != nil {
		targets, err := remoteURLs(ctx, repo, action.Remote, "--push", "--all")
		if err != nil || !slices.Equal(displayRemoteURLs(targets), action.ExpectedRemoteURLs) {
			return errors.New("The remote destination has changed. Refresh before pushing")
		}
	}
	return nil
}

func displayRemoteURLs(raw string) []string {
	urls := []string{}
	for line := range strings.SplitSeq(strings.TrimSuffix(raw, "\n"), "\n") {
		if line != "" {
			urls = append(urls, displayRemote(line))
		}
	}
	return urls
}

func trackRemoteBranch(ctx context.Context, repo string, before checkoutVersion, action GitAction) (string, error) {
	if before.Branch == "" || before.Head == "" {
		return "", errors.New("Check out a branch with a commit first")
	}
	if err := verifyBranchTarget(ctx, repo, before, action, true); err != nil {
		return "", err
	}
	ref := "refs/remotes/" + action.Remote + "/" + before.Branch
	if _, err := gitWithContext(ctx, 15*time.Second, repo, "show-ref", "--verify", "--quiet", ref); err != nil {
		return "", errors.New("Remote branch is unavailable. Fetch and try again")
	}
	if err := fetchRemoteBranch(ctx, repo, action.Remote, before.Branch); err != nil {
		return "", err
	}
	current, err := readCheckoutWithContext(ctx, repo, false)
	if err != nil {
		return "", err
	}
	if err := verifyGitAction(action, current, false); err != nil {
		return "", err
	}
	if err := verifyBranchTarget(ctx, repo, current, action, true); err != nil {
		return "", err
	}
	return gitWithContext(ctx, 15*time.Second, repo, "branch", "--set-upstream-to="+ref, "--", before.Branch)
}
