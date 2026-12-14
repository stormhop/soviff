package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func gitPublishState(repo string) (publishState, error) {
	v, err := readReviewInputs(repo, true)
	if err != nil {
		return publishState{}, err
	}
	return gitPublishStateFromInputs(v)
}

func TestReadStagedTreeWithConcurrentIndexLock(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "hello.go", "partially staged\n")
	run(t, dir, "add", "hello.go")
	expected := strings.TrimSpace(run(t, dir, "write-tree"))
	write(t, dir, "hello.go", "later change\n")
	lock := filepath.Join(dir, ".git", "index.lock")
	if err := os.WriteFile(lock, []byte("another process"), 0600); err != nil {
		t.Fatal(err)
	}
	state, err := gitPublishState(dir)
	if err != nil || state.IndexTree != expected || len(state.Staged) != 1 || len(state.Unstaged) != 1 {
		t.Fatalf("concurrent read: %+v, %v", state, err)
	}
	if data, err := os.ReadFile(lock); err != nil || string(data) != "another process" {
		t.Fatalf("changed external lock: %q, %v", data, err)
	}
}

func publishRequest(t *testing.T, api *API, operation string, payload any, result any) (int, string) {
	t.Helper()
	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest("POST", "/api/git/"+operation, bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	api.ServeHTTP(response, request)
	if result != nil && response.Code == 200 {
		if err := json.Unmarshal(response.Body.Bytes(), result); err != nil {
			t.Fatal(err)
		}
	}
	return response.Code, response.Body.String()
}

func guardedAction(s publishState) GitAction {
	return GitAction{ExpectedHead: &s.Head, ExpectedIndex: &s.IndexTree, ExpectedBranch: &s.Branch}
}

func TestPublishToArbitraryRemote(t *testing.T) {
	t.Parallel()
	repo := repo(t)
	run(t, repo, "branch", "-m", "topic/user-change")
	bare := t.TempDir()
	run(t, bare, "init", "--bare", "-b", "trunk")
	run(t, repo, "remote", "add", "team", bare)
	run(t, repo, "remote", "add", "unused", "https://account:token@example.invalid/test.git?key=secret")
	write(t, repo, "partial.txt", "staged content\n")
	run(t, repo, "add", "--", "partial.txt")
	write(t, repo, "partial.txt", "unstaged content\n")
	api := &API{}
	var s publishState
	if code, msg := publishRequest(t, api, "state", Query{Repo: repo}, &s); code != 200 || s.Branch != "topic/user-change" || s.IndexTree == "" || len(s.Staged) != 1 || len(s.Unstaged) != 1 || s.Author == "" || strings.Contains(msg, "token") || strings.Contains(msg, "secret") {
		t.Fatalf("state: %d %s", code, msg)
	}

	req := Request{Query: Query{Repo: repo}, GitAction: guardedAction(s)}
	req.Message = "User's subject\n\nUser's body."
	if code, msg := publishRequest(t, api, "commit", req, nil); code != 200 {
		t.Fatal(msg)
	}
	head := run(t, repo, "rev-parse", "HEAD")
	if tree := run(t, repo, "rev-parse", "HEAD^{tree}"); tree != s.IndexTree {
		t.Fatalf("committed %s instead of %s", tree, s.IndexTree)
	}
	if body := run(t, repo, "log", "-1", "--format=%B"); body != req.Message {
		t.Fatal(body)
	}
	if got := run(t, repo, "diff", "--name-only"); got != "partial.txt" {
		t.Fatalf("lost unstaged change: %s", got)
	}
	if code, _ := publishRequest(t, api, "commit", req, nil); code == 200 {
		t.Fatal("duplicate commit accepted")
	}
	req.ExpectedHead = &head
	req.Remote, req.Destination = "team", "reviews/first"
	req.ExpectedRemoteURLs = s.RemoteURLs["unused"]
	if code, _ := publishRequest(t, api, "push", req, nil); code == 200 {
		t.Fatal("pushed to a destination different from the preview")
	}
	req.ExpectedRemoteURLs = s.RemoteURLs["team"]
	run(t, repo, "tag", "-a", "local-only", "-m", "Keep this tag local")
	run(t, repo, "config", "push.followTags", "true")
	for range 2 {
		if code, msg := publishRequest(t, api, "push", req, nil); code != 200 {
			t.Fatal(msg)
		}
	}
	if remoteHead := run(t, bare, "rev-parse", "refs/heads/reviews/first"); remoteHead != head {
		t.Fatalf("remote %s, expected %s", remoteHead, head)
	}
	if refs := run(t, bare, "for-each-ref", "--format=%(refname)"); refs != "refs/heads/reviews/first" {
		t.Fatal("push also published unrelated refs", refs)
	}
	if tracking := run(t, repo, "rev-parse", "--symbolic-full-name", "@{upstream}"); tracking != "refs/remotes/team/reviews/first" {
		t.Fatal(tracking)
	}
	run(t, repo, "config", "remote.pushDefault", "unused")
	current, err := gitPublishState(repo)
	if err != nil || current.PreferredRemote != "unused" || current.UpstreamRemote != "team" || current.UpstreamBranch != "reviews/first" {
		t.Fatal("push destination and upstream were conflated", current, err)
	}
	run(t, repo, "config", "branch.topic/user-change.pushRemote", "team")
	current, err = gitPublishState(repo)
	if err != nil || current.PreferredRemote != "team" {
		t.Fatal("branch-specific push remote was ignored", current, err)
	}
	run(t, bare, "update-ref", "refs/heads/reviews/first", head+"^")
	foreign := filepath.Join(t.TempDir(), "other")
	run(t, repo, "worktree", "add", "-b", "foreign", foreign, s.Head)
	write(t, foreign, "foreign.txt", "another user's changes")
	run(t, foreign, "add", "--", "foreign.txt")
	run(t, foreign, "commit", "-m", "Advance remote branch")
	advanced := run(t, foreign, "rev-parse", "HEAD")
	run(t, foreign, "push", "team", "HEAD:refs/heads/reviews/first")
	current, err = gitPublishState(repo)
	if err != nil || current.Ahead == nil || current.Behind == nil || *current.Ahead != 1 || *current.Behind != 1 {
		t.Fatalf("unexpected divergence: %+v %v", current, err)
	}
	if code, msg := publishRequest(t, api, "push", req, nil); code == 200 || !strings.Contains(msg, "rejected") || run(t, bare, "rev-parse", "refs/heads/reviews/first") != advanced {
		t.Fatalf("non-fast-forward push: %d %s", code, msg)
	}
	req.Remote = bare
	if code, _ := publishRequest(t, api, "push", req, nil); code == 200 {
		t.Fatal("accepted a URL outside the remote selection")
	}
}

func TestPublishFirstCommitAndStaleGuard(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	run(t, dir, "init", "-b", "arbitrary")
	run(t, dir, "config", "user.name", "User")
	run(t, dir, "config", "user.email", "user@example.invalid")
	write(t, dir, "one", "first")
	run(t, dir, "add", "one")
	v, err := readCheckout(dir, true)
	if err != nil || v.Head != "" || v.Branch != "arbitrary" {
		t.Fatal(v, err)
	}
	write(t, dir, "other", "other")
	run(t, dir, "add", "other")
	_, err = commitStaged(context.Background(), dir, v, GitAction{Message: "First"})
	if err == nil {
		t.Fatal("committed unseen staged content")
	}
	run(t, dir, "rm", "--cached", "other")
	if _, err := commitStaged(context.Background(), dir, v, GitAction{Message: "First"}); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "ls-tree", "--name-only", "HEAD"); got != "one" {
		t.Fatal(got)
	}
}

func TestCommitWithoutConfiguredIdentityUsesOneCommitIdentity(t *testing.T) {
	dir := t.TempDir()
	globalConfig := filepath.Join(t.TempDir(), "gitconfig")
	if err := os.WriteFile(globalConfig, nil, 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CONFIG_GLOBAL", globalConfig)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	run(t, dir, "init", "-b", "main")
	run(t, dir, "config", "user.useConfigOnly", "true")
	write(t, dir, "first.txt", "first\n")
	run(t, dir, "add", "first.txt")
	api := &API{}
	var state publishState
	if code, msg := publishRequest(t, api, "state", Query{Repo: dir}, &state); code != 200 || state.Author != "" {
		t.Fatalf("state: %d %s %+v", code, msg, state)
	}
	request := Request{Query: Query{Repo: dir}, GitAction: guardedAction(state)}
	request.Message = "First commit"
	if code, msg := publishRequest(t, api, "commit", request, nil); code == 200 || !strings.Contains(msg, "name and email") {
		t.Fatalf("missing identity was accepted: %d %s", code, msg)
	}
	request.AuthorName = "Review User"
	request.AuthorEmail = "review@example.invalid"
	if code, msg := publishRequest(t, api, "commit", request, nil); code != 200 {
		t.Fatalf("commit: %d %s", code, msg)
	}
	if got := run(t, dir, "show", "-s", "--format=%an <%ae>|%cn <%ce>", "HEAD"); got != "Review User <review@example.invalid>|Review User <review@example.invalid>" {
		t.Fatalf("commit identity = %q", got)
	}
	for _, key := range []string{"user.name", "user.email"} {
		if got, err := git(dir, "config", "--local", "--get", key); err == nil {
			t.Fatalf("identity %q was saved to repository config: %s", key, got)
		}
	}
}

func TestCommitIdentityValidation(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	run(t, dir, "init", "-b", "main")
	for _, input := range [][2]string{{"", "review@example.invalid"}, {"Review User", "not-an-email"}, {"Review\nUser", "review@example.invalid"}} {
		if _, err := validatedCommitIdentity(context.Background(), dir, input[0], input[1]); err == nil {
			t.Fatalf("accepted invalid identity %q", input)
		}
	}
}

func TestCommitHooksAndGitIndexLock(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "one.txt", "one\n")
	run(t, dir, "add", "one.txt")
	before := run(t, dir, "rev-parse", "HEAD")
	v, err := readCheckout(dir, true)
	if err != nil {
		t.Fatal(err)
	}
	indexLock := filepath.Join(dir, ".git", "index.lock")
	if err := os.WriteFile(indexLock, []byte("another Git process"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := commitStaged(context.Background(), dir, v, GitAction{Message: "blocked"}); err == nil {
		t.Fatal("ignored index lock")
	}
	if data, err := os.ReadFile(indexLock); err != nil || string(data) != "another Git process" {
		t.Fatal(string(data), err)
	}
	if err := os.Remove(indexLock); err != nil {
		t.Fatal(err)
	}
	hook := filepath.Join(dir, ".git", "hooks", "pre-commit")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\necho 'Project hook declined' >&2\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := commitStaged(context.Background(), dir, v, GitAction{Message: "blocked"}); err == nil || !strings.Contains(err.Error(), "Project hook declined") {
		t.Fatal(err)
	}
	if before != run(t, dir, "rev-parse", "HEAD") || run(t, dir, "write-tree") != v.IndexTree {
		t.Fatal("failed commit changed HEAD or index")
	}
	if err := os.WriteFile(hook, []byte("#!/bin/sh\nprintf 'formatted\\n' > one.txt\ngit add -- one.txt\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := commitStaged(context.Background(), dir, v, GitAction{Message: "formatted"}); err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "show", "HEAD:one.txt"); got != "formatted" || run(t, dir, "status", "--porcelain") != "" {
		t.Fatal("hook output not committed consistently", got)
	}
}

func TestPublishDuringConflictAndAgentRun(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	run(t, dir, "switch", "-c", "other")
	write(t, dir, "hello.go", "one\n")
	run(t, dir, "commit", "-am", "One")
	run(t, dir, "switch", "main")
	write(t, dir, "hello.go", "two\n")
	run(t, dir, "commit", "-am", "Two")
	if _, err := git(dir, "merge", "other"); err == nil {
		t.Fatal("expected fixture conflict")
	}
	root, err := Root(dir)
	if err != nil {
		t.Fatal(err)
	}
	s, err := gitPublishState(root)
	if err != nil || !s.Conflicted || len(s.Unstaged) == 0 {
		t.Fatal(s, err)
	}
	if _, err := commitStaged(context.Background(), root, s.checkoutVersion, GitAction{Message: "unresolved"}); err == nil {
		t.Fatal("accepted conflicting index")
	}
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	api := &API{Harness: h}
	h.active["running"] = func() {}
	h.activeWorkspaces["running"] = root
	if _, err := api.beginGitWrite(root); err == nil {
		t.Fatal("allowed a Git write in the active agent's checkout")
	}
	delete(h.active, "running")
	delete(h.activeWorkspaces, "running")
	done, err := api.beginGitWrite(root)
	if err != nil {
		t.Fatal(err)
	}
	defer done()
	if _, err := h.SendThread(ThreadSendRequest{Repo: root, Prompt: "test"}); err == nil || !strings.Contains(err.Error(), "Git operation") {
		t.Fatal("agent ignored pending Git write", err)
	}
}

func TestPushBypassesBackgroundGitSlotsAndCommitReturnsHead(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	bare := t.TempDir()
	run(t, bare, "init", "--bare", "-b", "main")
	run(t, dir, "remote", "add", "origin", bare)
	write(t, dir, "fast.txt", "content\n")
	run(t, dir, "add", "fast.txt")

	api := &API{}
	var s publishState
	if code, msg := publishRequest(t, api, "state", Query{Repo: dir}, &s); code != 200 {
		t.Fatalf("state: %d %s", code, msg)
	}

	releases := make([]func(), 0, 4)
	for range 4 {
		rel, err := acquireGitSlot(context.Background(), dir)
		if err != nil {
			t.Fatal(err)
		}
		releases = append(releases, rel)
	}
	defer func() {
		for _, rel := range releases {
			rel()
		}
	}()

	commitReq := Request{Query: Query{Repo: dir}, GitAction: guardedAction(s)}
	commitReq.Message = "Fast push test"
	var commitRes map[string]string
	if code, msg := publishRequest(t, api, "commit", commitReq, &commitRes); code != 200 {
		t.Fatalf("commit while slots full: %d %s", code, msg)
	}
	head := commitRes["head"]
	if head == "" {
		t.Fatalf("commit response missing head: %+v", commitRes)
	}

	pushReq := Request{Query: Query{Repo: dir}, GitAction: guardedAction(s)}
	pushReq.ExpectedHead = &head
	pushReq.Remote = "origin"
	pushReq.Destination = s.Branch
	pushReq.ExpectedRemoteURLs = s.RemoteURLs["origin"]
	if code, msg := publishRequest(t, api, "push", pushReq, nil); code != 200 {
		t.Fatalf("push while slots full: %d %s", code, msg)
	}
	for _, rel := range releases {
		rel()
	}
	releases = nil
	if got := run(t, dir, "rev-parse", "HEAD"); got != head {
		t.Fatalf("commit head = %s, want %s", head, got)
	}
	if remoteHead := run(t, bare, "rev-parse", "refs/heads/"+s.Branch); remoteHead != head {
		t.Fatalf("remote head = %s, want %s", remoteHead, head)
	}
}

func TestNetworkGitExtraEnvRespectsCoreSSHCommand(t *testing.T) {
	t.Setenv("GIT_SSH_COMMAND", "")
	t.Setenv("GIT_SSH", "")
	dir := repo(t)
	ctx := withInteractiveGit(context.Background())
	got := networkGitExtraEnv(ctx, dir)
	if len(got) != 1 || got[0] != "GIT_SSH_COMMAND=ssh -o BatchMode=yes" {
		t.Fatalf("default networkGitExtraEnv = %v", got)
	}
	run(t, dir, "config", "core.sshCommand", "ssh -i ~/.ssh/custom")
	if got := networkGitExtraEnv(ctx, dir); len(got) != 0 {
		t.Fatalf("configured core.sshCommand should not be overridden, got %v", got)
	}
}

func TestCommitHookStdoutAndCommitMsgFailure(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "hooked.txt", "changed\n")
	run(t, dir, "add", "hooked.txt")
	beforeHead := run(t, dir, "rev-parse", "HEAD")
	var s publishState
	if code, msg := publishRequest(t, &API{}, "state", Query{Repo: dir}, &s); code != 200 {
		t.Fatalf("state: %d %s", code, msg)
	}

	preCommit := filepath.Join(dir, ".git", "hooks", "pre-commit")
	if err := os.WriteFile(preCommit, []byte("#!/bin/sh\necho 'Stdout lint failure line 1'\necho 'Stdout lint failure line 2'\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	req := Request{Query: Query{Repo: dir}, GitAction: guardedAction(s)}
	req.Message = "Trigger stdout hook"
	var errResp map[string]string
	code, body := publishRequest(t, &API{}, "commit", req, nil)
	_ = json.Unmarshal([]byte(body), &errResp)
	if code != 400 || errResp["code"] != "git_hook_failed" || !strings.Contains(errResp["error"], "Stdout lint failure line 1") || !strings.Contains(errResp["error"], "Stdout lint failure line 2") {
		t.Fatalf("unexpected pre-commit failure: code=%d body=%s", code, body)
	}
	if got := run(t, dir, "rev-parse", "HEAD"); got != beforeHead {
		t.Fatalf("HEAD changed after failed hook: %s", got)
	}
	if err := os.Remove(preCommit); err != nil {
		t.Fatal(err)
	}

	commitMsg := filepath.Join(dir, ".git", "hooks", "commit-msg")
	if err := os.WriteFile(commitMsg, []byte("#!/bin/sh\necho 'Invalid commit-msg subject' >&2\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	errResp = nil
	code, body = publishRequest(t, &API{}, "commit", req, nil)
	_ = json.Unmarshal([]byte(body), &errResp)
	if code != 400 || errResp["code"] != "git_hook_failed" || !strings.Contains(errResp["error"], "Invalid commit-msg subject") {
		t.Fatalf("unexpected commit-msg failure: code=%d body=%s", code, body)
	}
}

func TestAmendWithoutMessageUsesNoEdit(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	origMsg := run(t, dir, "log", "-1", "--format=%B")
	write(t, dir, "extra.txt", "amended\n")
	run(t, dir, "add", "extra.txt")
	var s publishState
	if code, msg := publishRequest(t, &API{}, "state", Query{Repo: dir}, &s); code != 200 {
		t.Fatalf("state: %d %s", code, msg)
	}
	req := Request{Query: Query{Repo: dir}, GitAction: guardedAction(s)}
	req.Amend = true
	req.Message = ""
	if code, msg := publishRequest(t, &API{}, "commit", req, nil); code != 200 {
		t.Fatalf("amend without message failed: %d %s", code, msg)
	}
	if got := run(t, dir, "log", "-1", "--format=%B"); got != origMsg {
		t.Fatalf("amended message = %q, want %q", got, origMsg)
	}
	if got := run(t, dir, "show", "HEAD:extra.txt"); got != "amended" {
		t.Fatalf("amended file missing: %q", got)
	}
}

func TestIndexLockCodeAndBrokenRemoteState(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	write(t, dir, "one.txt", "one\n")
	run(t, dir, "add", "one.txt")
	run(t, dir, "config", "remote.broken.url", "")

	var s publishState
	if code, msg := publishRequest(t, &API{}, "state", Query{Repo: dir}, &s); code != 200 {
		t.Fatalf("state with broken remote failed: %d %s", code, msg)
	}
	if urls, ok := s.RemoteURLs["broken"]; !ok || len(urls) != 0 {
		t.Fatalf("expected empty URL list for broken remote, got %+v", s.RemoteURLs)
	}

	lock := filepath.Join(dir, ".git", "index.lock")
	if err := os.WriteFile(lock, []byte("locked"), 0600); err != nil {
		t.Fatal(err)
	}
	req := Request{Query: Query{Repo: dir}, GitAction: guardedAction(s)}
	req.Message = "Blocked by lock"
	code, body := publishRequest(t, &API{}, "commit", req, nil)
	var errResp map[string]string
	_ = json.Unmarshal([]byte(body), &errResp)
	if code != 400 || errResp["code"] != "git_index_locked" || !strings.Contains(errResp["error"], "index.lock") {
		t.Fatalf("expected git_index_locked, got code=%d body=%s", code, body)
	}
}

func TestMissingIdentityCodeAndRemoteHookPushRejection(t *testing.T) {
	t.Parallel()
	dir := repo(t)
	bare := t.TempDir()
	run(t, bare, "init", "--bare", "-b", "main")
	run(t, dir, "remote", "add", "origin", bare)
	hook := filepath.Join(bare, "hooks", "pre-receive")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\necho 'Protected branch main requires PR' >&2\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	var s publishState
	if code, msg := publishRequest(t, &API{}, "state", Query{Repo: dir}, &s); code != 200 {
		t.Fatalf("state: %d %s", code, msg)
	}
	pushReq := Request{Query: Query{Repo: dir}, GitAction: guardedAction(s)}
	pushReq.Remote = "origin"
	pushReq.Destination = "main"
	pushReq.ExpectedRemoteURLs = s.RemoteURLs["origin"]
	code, body := publishRequest(t, &API{}, "push", pushReq, nil)
	var errResp map[string]string
	_ = json.Unmarshal([]byte(body), &errResp)
	if code != 400 || errResp["code"] != "git_push_remote_rejected" || !strings.Contains(errResp["error"], "Protected branch main requires PR") {
		t.Fatalf("expected git_push_remote_rejected, got code=%d body=%s", code, body)
	}
}

func TestMissingIdentityReturnsErrorCode(t *testing.T) {
	dir := t.TempDir()
	globalConfig := filepath.Join(t.TempDir(), "gitconfig")
	if err := os.WriteFile(globalConfig, nil, 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CONFIG_GLOBAL", globalConfig)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	run(t, dir, "init", "-b", "main")
	run(t, dir, "config", "user.useConfigOnly", "true")
	write(t, dir, "first.txt", "first\n")
	run(t, dir, "add", "first.txt")
	var s publishState
	if code, msg := publishRequest(t, &API{}, "state", Query{Repo: dir}, &s); code != 200 {
		t.Fatalf("state: %d %s", code, msg)
	}
	req := Request{Query: Query{Repo: dir}, GitAction: guardedAction(s)}
	req.Message = "First"
	code, body := publishRequest(t, &API{}, "commit", req, nil)
	var errResp map[string]string
	_ = json.Unmarshal([]byte(body), &errResp)
	if code != 400 || errResp["code"] != "git_identity_required" {
		t.Fatalf("expected git_identity_required, got code=%d body=%s", code, body)
	}
}

func TestFriendlyRemoteErrorClassificationAndRedaction(t *testing.T) {
	t.Parallel()
	cases := []struct {
		raw      string
		wantCode string
		noSecret string
	}{
		{"fatal: could not read Username for 'https://user:secret_token@github.com': terminal prompts disabled", "git_push_auth", "secret_token"},
		{"remote: Invalid username or token.\nfatal: Authentication failed for 'https://alice:topsecret@example.com/repo.git/'", "git_push_auth", "topsecret"},
		{"fatal: unable to access 'https://user:token-secret@example.com/team/repo.git/': The requested URL returned error: 403", "git_remote_permission_denied", "token-secret"},
		{"remote: Invalid username or token.\nfatal: unable to access 'https://user:token-secret@example.com/team/repo.git/': The requested URL returned error: 403", "git_push_auth", "token-secret"},
		{"git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.", "git_push_auth", ""},
		{"To https://example.com/repo.git\n ! [rejected] main -> main (non-fast-forward)\nerror: failed to push some refs", "git_push_rejected", ""},
		{"fatal: unable to access 'https://example.test/': The requested URL returned error: 404", "git_remote_not_found", ""},
		{"fatal: unable to access 'https://example.test/': The requested URL returned error: 429", "git_remote_rate_limited", ""},
		{"fatal: unable to access 'https://example.test/': SSL certificate problem: certificate has expired", "git_remote_certificate", ""},
		{"fatal: Could not resolve host: offline.example.invalid", "git_remote_unreachable", ""},
		{"CONFLICT (content): Merge conflict in app.ts\nAutomatic merge failed; fix conflicts and then commit the result.", "git_conflict", ""},
	}
	for _, tc := range cases {
		got := friendlyRemoteError(errors.New(tc.raw))
		if errorCode(got) != tc.wantCode {
			t.Fatalf("friendlyRemoteError(%q) code = %q, want %q", tc.raw, errorCode(got), tc.wantCode)
		}
		if tc.noSecret != "" && strings.Contains(got.Error(), tc.noSecret) {
			t.Fatalf("credential leaked in %q", got.Error())
		}
	}
}

func TestCommitFailureClassification(t *testing.T) {
	for message, want := range map[string]string{
		"fatal: cannot lock ref 'HEAD'":                                     "git_commit_failed",
		"error: no space left on device":                                    "git_commit_failed",
		"gpg failed to sign the data\nfatal: failed to write commit object": "git_signing_failed",
		"nothing to commit, working tree clean":                             "git_nothing_to_commit",
		"pre-commit: lint failed":                                           "git_hook_failed",
	} {
		if got := errorCode(classifyCommitError(errors.New(message))); got != want {
			t.Errorf("%s: got %s, want %s", message, got, want)
		}
	}
}

func TestFetchWithoutOriginRemote(t *testing.T) {
	t.Parallel()
	r := repo(t)
	bare := t.TempDir()
	run(t, bare, "init", "--bare", "-b", "main")
	run(t, r, "remote", "add", "upstream", bare)
	api := &API{}
	if code, msg := publishRequest(t, api, "fetch", Request{Query: Query{Repo: r}}, nil); code != 200 {
		t.Fatalf("fetch without origin failed: %d %s", code, msg)
	}
}
