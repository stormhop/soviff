package api

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func trackingFixture(t *testing.T) (string, string, *API) {
	t.Helper()
	source := repo(t)
	parent := t.TempDir()
	run(t, parent, "clone", source, "copy")
	local, err := Root(filepath.Join(parent, "copy"))
	if err != nil {
		t.Fatal(err)
	}
	run(t, local, "config", "user.name", "Test")
	run(t, local, "config", "user.email", "test@example.invalid")
	a := &API{}
	t.Cleanup(a.Close)
	return local, source, a
}

func trackingState(t *testing.T, a *API, repo string) publishState {
	t.Helper()
	var state publishState
	if code, message := publishRequest(t, a, "state", Query{Repo: repo}, &state); code != 200 {
		t.Fatal(message)
	}
	return state
}

func trackingRequest(s publishState, remote string) Request {
	req := Request{Query: Query{Repo: s.Repo}, GitAction: guardedAction(s)}
	req.Remote = remote
	req.RemoteURL = s.FetchURLs[remote]
	req.Destination = s.Branch
	return req
}

func TestTrackExistingBranchWithoutPublishingOrMerging(t *testing.T) {
	t.Parallel()
	local, remote, a := trackingFixture(t)
	run(t, local, "branch", "--unset-upstream")
	run(t, local, "remote", "set-head", "origin", "-d")
	run(t, local, "switch", "-c", "topic")
	if state := trackingState(t, a, local); len(state.TrackingRemotes) != 0 {
		t.Fatal(state)
	}
	run(t, local, "switch", "main")
	before := run(t, local, "rev-parse", "HEAD")
	write(t, local, "staged", "keep")
	run(t, local, "add", "staged")
	write(t, local, "staged", "unstaged")
	for range 4 {
		run(t, remote, "commit", "--allow-empty", "-m", "New remote commit")
	}
	newHead := run(t, remote, "rev-parse", "main")
	s := trackingState(t, a, local)
	if s.UpstreamBranch != "" || !slices.Equal(s.TrackingRemotes, []string{"origin"}) || run(t, local, "rev-parse", "origin/main") != before {
		t.Fatal(s)
	}
	req := trackingRequest(s, "origin")
	if code, message := publishRequest(t, a, "track", req, nil); code != 200 {
		t.Fatal(message)
	}
	linked := trackingState(t, a, local)
	if linked.UpstreamRemote != "origin" || linked.UpstreamBranch != "main" || linked.Head != before ||
		linked.Ahead == nil || *linked.Ahead != 0 || linked.Behind == nil || *linked.Behind != 4 ||
		linked.IndexTree != s.IndexTree || len(linked.TrackingRemotes) != 0 || run(t, remote, "rev-parse", "main") != newHead {
		t.Fatal(linked)
	}
	if data, err := os.ReadFile(filepath.Join(local, "staged")); err != nil || string(data) != "unstaged" {
		t.Fatal(string(data), err)
	}
	if code, _ := publishRequest(t, a, "track", req, nil); code == 200 {
		t.Fatal("accepted a stale tracking request")
	}
}

func TestTrackingCandidatesAndRemoteGuards(t *testing.T) {
	t.Parallel()
	local, source, a := trackingFixture(t)
	run(t, local, "branch", "--unset-upstream")
	run(t, local, "remote", "add", "backup", source)
	run(t, local, "fetch", "backup")
	s := trackingState(t, a, local)
	if !slices.Equal(s.TrackingRemotes, []string{"backup", "origin"}) || s.PreferredRemote != "origin" {
		t.Fatal(s)
	}
	req := trackingRequest(s, "backup")
	run(t, local, "remote", "set-url", "backup", repo(t))
	if code, _ := publishRequest(t, a, "track", req, nil); code == 200 {
		t.Fatal("accepted a changed remote")
	}
	run(t, local, "switch", "-c", "feature/slash")
	if code, _ := publishRequest(t, a, "track", trackingRequest(s, "origin"), nil); code == 200 {
		t.Fatal("accepted a changed checkout")
	}
	run(t, local, "tag", "feature/slash")
	run(t, local, "switch", "main")
	refs, err := a.sidebarGit(t.Context(), local, "git/branches", Request{})
	if err != nil || !slices.Contains(refs.([]string), "feature/slash") {
		t.Fatal(refs, err)
	}
	if _, err := a.sidebarGit(t.Context(), local, "git/checkout", Request{BranchName: "feature/slash"}); err != nil {
		t.Fatal(err)
	}
	run(t, local, "config", "branch.feature/slash.remote", "origin")
	req = trackingRequest(trackingState(t, a, local), "origin")
	req.ExpectedRemoteURLs = s.RemoteURLs["origin"]
	if code, message := publishRequest(t, a, "push", req, nil); code != 200 {
		t.Fatal(message)
	}
	if got := run(t, local, "rev-parse", "--symbolic-full-name", "@{upstream}"); got != "refs/remotes/origin/feature/slash" {
		t.Fatal(got)
	}
	run(t, source, "branch", "-D", "feature/slash")
	run(t, local, "fetch", "--prune", "origin")
	if !trackingState(t, a, local).UpstreamGone {
		t.Fatal("missed a pruned tracking branch")
	}
}

func TestPullAndSyncRejectStaleTargetsBeforeFetch(t *testing.T) {
	t.Parallel()
	local, source, a := trackingFixture(t)
	s := trackingState(t, a, local)
	req := trackingRequest(s, "origin")
	req.ExpectedRemoteURLs = s.RemoteURLs["origin"]
	run(t, source, "switch", "-c", "other")
	run(t, source, "commit", "--allow-empty", "-m", "Unreviewed branch")
	run(t, local, "config", "branch.main.merge", "refs/heads/other")
	reject := func(reason string) {
		t.Helper()
		for _, route := range []string{"git/pull", "git/fast-forward", "git/sync"} {
			if _, err := a.sidebarGit(t.Context(), local, route, req); err == nil || !strings.Contains(err.Error(), reason) {
				t.Fatalf("%s: %v", route, err)
			}
			if run(t, local, "rev-parse", "HEAD") != s.Head || run(t, source, "rev-parse", "main") != s.Head {
				t.Fatal("changed a branch after the remote target changed")
			}
		}
	}
	reject("upstream branch changed")
	run(t, local, "config", "branch.main.merge", "refs/heads/main")
	run(t, local, "remote", "set-url", "origin", repo(t))
	reject("remote URL changed")
	if _, err := os.Stat(filepath.Join(local, ".git", "FETCH_HEAD")); !os.IsNotExist(err) {
		t.Fatal("fetched before checking the target", err)
	}
}

func TestRebaseRejectsChangedURLAndDeletedBranch(t *testing.T) {
	t.Parallel()
	local, source, a := trackingFixture(t)
	run(t, local, "switch", "-c", "topic")
	run(t, source, "commit", "--allow-empty", "-m", "Upstream")
	run(t, local, "fetch", "origin")
	s := trackingState(t, a, local)
	req := trackingRequest(s, "origin")
	req.Base = "origin/main"
	run(t, local, "remote", "set-url", "origin", repo(t))
	if _, err := a.sidebarGit(t.Context(), local, "git/rebase", req); err == nil || !strings.Contains(err.Error(), "remote URL changed") {
		t.Fatal(err)
	}
	run(t, local, "remote", "set-url", "origin", source)
	run(t, source, "branch", "-m", "trunk")
	if _, err := a.sidebarGit(t.Context(), local, "git/rebase", req); err == nil {
		t.Fatal("rebased onto a deleted remote branch")
	}
	if run(t, local, "rev-parse", "HEAD") != s.Head {
		t.Fatal("changed the checkout after a failed target check")
	}
}

func TestGraphActionsRejectChangedBranchAtSameHead(t *testing.T) {
	t.Parallel()
	local, _, a := trackingFixture(t)
	s := trackingState(t, a, local)
	run(t, local, "switch", "-c", "other")
	for _, route := range []string{"git/checkout", "git/cherry-pick", "git/revert"} {
		req := Request{GitAction: guardedAction(s), Query: Query{Head: s.Head}, Action: "detach"}
		if _, err := a.sidebarGit(t.Context(), local, route, req); err == nil || !strings.Contains(err.Error(), "Refresh and review") {
			t.Fatalf("%s: %v", route, err)
		}
	}
	if run(t, local, "branch", "--show-current") != "other" || run(t, local, "rev-parse", "HEAD") != s.Head {
		t.Fatal("stale graph action changed the checkout")
	}
}
