package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

func operationName(repo string) (string, error) {
	dir, err := resolveGitDir(repo)
	if err != nil {
		return "", err
	}
	for _, candidate := range []struct{ name, file string }{{"am", "rebase-apply/applying"}, {"rebase", "rebase-merge"}, {"rebase", "rebase-apply"}, {"merge", "MERGE_HEAD"}, {"cherry-pick", "CHERRY_PICK_HEAD"}, {"revert", "REVERT_HEAD"}} {
		if _, err := os.Stat(filepath.Join(dir, candidate.file)); err == nil {
			return candidate.name, nil
		} else if !os.IsNotExist(err) {
			return "", err
		}
	}
	todo, err := os.ReadFile(filepath.Join(dir, "sequencer", "todo"))
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil
		}
		return "", err
	}
	fields := strings.Fields(string(todo))
	if len(fields) == 0 {
		return "", nil
	}
	switch fields[0] {
	case "pick", "p":
		return "cherry-pick", nil
	case "revert":
		return "revert", nil
	}
	return "", nil
}

func checkSequencerStep(ctx context.Context, repo, op, action string) error {
	if (op != "cherry-pick" && op != "revert") || action == "abort" {
		return nil
	}
	dir, err := resolveGitDir(repo)
	if err != nil {
		return err
	}
	marker := map[string]string{"cherry-pick": "CHERRY_PICK_HEAD", "revert": "REVERT_HEAD"}[op]
	if _, err := os.Stat(filepath.Join(dir, marker)); err == nil {
		return nil
	} else if !os.IsNotExist(err) {
		return err
	}
	safety, err := os.ReadFile(filepath.Join(dir, "sequencer", "abort-safety"))
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	head, err := optionalGitWithContext(ctx, repo, "rev-parse", "--quiet", "--verify", "HEAD^{commit}")
	if err != nil {
		return err
	}
	unapplied := strings.TrimSpace(string(safety)) == head
	if unapplied && action == "continue" {
		return errors.New("The current commit was not applied. Skip it or abort the operation")
	}
	if !unapplied && action == "skip" {
		return errors.New("The current commit is already done. Continue to the next one")
	}
	return nil
}

func rejectDuringAm(repo, action string) error {
	op, err := operationName(repo)
	if err == nil && op == "am" {
		err = errors.New("Finish or abort git am before " + action)
	}
	return err
}

type conflictFile struct {
	Kind    string `json:"kind"`
	Missing bool   `json:"missing"`
}

func conflictFromStatus(parts []string) conflictFile {
	return conflictFile{Kind: parts[1], Missing: parts[6] == "000000"}
}

func reviewConflictDeletion(ctx context.Context, repo string, r Request) (string, error) {
	v, err := readCheckout(repo, true)
	if err != nil {
		return "", err
	}
	if err = verifyGitAction(r.GitAction, v, true); err != nil {
		return "", err
	}
	root, err := os.OpenRoot(repo)
	if err != nil {
		return "", err
	}
	defer root.Close()
	if err := sidebarPath(root, r.Path, false); err != nil {
		return "", err
	}
	raw, err := gitWithContext(ctx, 30*time.Second, repo, "--no-optional-locks", "status", "--porcelain=v2", "-z", "--", r.Path)
	if err != nil {
		return "", err
	}
	parts := strings.SplitN(strings.TrimSuffix(raw, "\x00"), " ", 11)
	if len(parts) != 11 || parts[0] != "u" || parts[10] != r.Path {
		return "", errors.New("The file is no longer conflicted")
	}
	c := conflictFromStatus(parts)
	if !c.Missing && c.Kind != "DU" && c.Kind != "UD" {
		return "", errors.New("This conflict must be resolved in the file")
	}
	hash, _, _, err := worktreeSourceHash(repo, r.Path)
	if err != nil || r.Action == "preview" {
		return hash, err
	}
	if r.Action != "resolve" || r.Hash != hash {
		return "", errors.New("File changed. Review the deletion again")
	}
	return gitWithContext(ctx, 30*time.Second, repo, "rm", "-f", "--", r.Path)
}

type lineCounts struct {
	Added   int `json:"added"`
	Deleted int `json:"deleted"`
}

var generatedDirectory = regexp.MustCompile(`(?i)(^|/)(__generated__|__pycache__|\.next|\.nuxt|coverage|dist|generated|node_modules|vendor)/`)
var lockfile = regexp.MustCompile(`(?i)(^|/)(bun\.lockb?|cargo\.lock|composer\.lock|flake\.lock|gemfile\.lock|go\.sum|gradle\.lockfile|mix\.lock|npm-shrinkwrap\.json|package-lock\.json|packages\.lock\.json|pipfile\.lock|pnpm-lock\.yaml|poetry\.lock|pubspec\.lock|uv\.lock|yarn\.lock)$`)
var generatedName = regexp.MustCompile(`(?i)(\.(generated|designer)\.[^./]+|[._](pb|pb2|pb2_grpc)\.([^./]+\.)*[^./]+|[._]gen\.[^./]+|_generated\.[^./]+|\.(g|freezed)\.dart|\.min\.(js|css|mjs)|\.(js|css|mjs)\.map|\.snap)$`)
var testPath = regexp.MustCompile(`(?i)(^|/)(__mocks__|__snapshots__|__tests__|cypress|e2e|spec|tests?|testdata)/|(\.(test|spec)\.[^./]+|[-_](test|spec)s?\.[^./]+|(^|/)test_[^./]*\.py|(^|/)conftest\.py|\.snap)$`)
var testType = regexp.MustCompile(`(Test|Tests|Spec)\.(java|kt|kts|scala|groovy|cs|swift|php|rb)$`)

func breakdownCategory(path string) string {
	switch {
	case generatedDirectory.MatchString(path) || lockfile.MatchString(path) || generatedName.MatchString(path):
		return "Generated"
	case testPath.MatchString(path) || testType.MatchString(path):
		return "Tests"
	default:
		return "Source"
	}
}

func fileBreakdown(files []File) map[string]lineCounts {
	counts := map[string]lineCounts{"Source": {}, "Tests": {}, "Generated": {}}
	for _, file := range files {
		category := breakdownCategory(file.Path)
		count := counts[category]
		count.Added += file.Added
		count.Deleted += file.Deleted
		counts[category] = count
	}
	return counts
}
func rewrittenUpstream(repo string) string {
	branch, err := git(repo, "symbolic-ref", "--quiet", "HEAD")
	if err != nil {
		return ""
	}
	upstream, err := git(repo, "rev-parse", "--verify", "@{upstream}^{commit}")
	if err != nil {
		return ""
	}
	upstream = strings.TrimSpace(upstream)
	history, err := git(repo, "reflog", "show", "--format=%H", "--max-count=1000", strings.TrimSpace(branch), "--")
	if err != nil {
		return ""
	}
	tips := uniquePaths(strings.Fields(history))
	if len(tips) == 0 {
		return ""
	}
	input := upstream + "\n^" + strings.Join(tips, "\n^") + "\n"
	missing, err := gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(input), nil, "rev-list", "--max-count=1", "--ignore-missing", "--stdin")
	if err != nil || strings.TrimSpace(missing) != "" {
		return ""
	}
	return upstream
}

func (a *API) sidebarGit(ctx context.Context, repo, route string, r Request) (any, error) {
	run := func(args ...string) (string, error) { return gitWithContext(ctx, 30*time.Second, repo, args...) }
	switch route {
	case "git/branches":
		if r.Action == "compare" {
			return comparisonBranches(run, r.Remote)
		}
		out, e := run("for-each-ref", "--sort=refname", "--sort=-committerdate", "--format=%(refname:lstrip=2)", "refs/heads")
		return strings.Fields(out), e
	case "git/graph":
		if r.Action == "details" {
			hash, err := commitRef(repo, r.Head)
			if err != nil {
				return nil, err
			}
			body, err := run("show", "--no-patch", "--format=%B", hash)
			if err != nil {
				return nil, err
			}
			return map[string]string{"message": strings.TrimRight(body, "\r\n"), "url": commitWebURL(repo, hash)}, nil
		}
		if r.Action == "structured" {
			return readGitGraphPage(run, repo, r.Base, r.Search, r.Offset)
		}
		if r.Action == "branch" {
			args := []string{"log", "--oneline", "-40", "HEAD"}
			if r.Base != "" && !strings.HasPrefix(r.Base, "-") {
				args = append(args, "^"+r.Base)
			}
			return run(args...)
		}
		args := []string{"log", "--exclude=refs/tovvu/*", "--exclude=refs/soviff/*", "--all", "--graph", "--decorate", "--decorate-refs-exclude=refs/tovvu/*", "--decorate-refs-exclude=refs/soviff/*", "--format=%x09%H%x09%D%x09%s"}
		if r.Action == "page" {
			args = []string{"log", "--exclude=refs/tovvu/*", "--exclude=refs/soviff/*", "--all", "--graph", "--decorate=short", "--decorate-refs-exclude=refs/tovvu/*", "--decorate-refs-exclude=refs/soviff/*", "--format=%x09%H%x09%D%x09%at%x09%an%x1f%s", "--max-count=101", "--skip=" + strconv.Itoa(max(0, r.Offset))}
			if r.Base != "" {
				ref, err := commitRef(repo, r.Base)
				if err != nil {
					return nil, err
				}
				args = []string{"log", ref, "--graph", "--decorate=short", "--decorate-refs-exclude=refs/tovvu/*", "--decorate-refs-exclude=refs/soviff/*", "--format=%x09%H%x09%D%x09%at%x09%an%x1f%s", "--max-count=101", "--skip=" + strconv.Itoa(max(0, r.Offset))}
			}
			if query := strings.TrimSpace(r.Search); query != "" {
				args = append(args, "--fixed-strings", "--regexp-ignore-case", "--grep="+query)
			}
		} else {
			args = append(args, "--max-count=200")
		}
		return run(args...)
	case "git/workspace-summary":
		return workspaceGitSummary(ctx, repo, r.Base, run)
	case "git/history":
		return readGitHistory(run, r.Base)
	case "git/path-commit":
		return latestPathCommit(run, r.Base, r.Head, r.Path)
	case "git/numstat-breakdown":
		args, err := comparison(Query{Repo: repo, Mode: "working"})
		if err != nil {
			return nil, err
		}
		if r.Base != "" && !strings.HasPrefix(r.Base, "-") {
			b, e := run("merge-base", "HEAD", r.Base)
			if e == nil {
				args = []string{strings.TrimSpace(b)}
			}
		}
		files, err := comparisonFilesWithContext(ctx, repo, args, "working")
		return fileBreakdown(files), err
	case "git/operation/state":
		return operationName(repo)
	case "git/agent-action":
		return a.gitAgentAction(ctx, repo, r)
	case "git/amend":
		r.Repo = repo
		r.Amend = true
		return a.handleGit(ctx, "commit", r)
	}
	done, err := a.beginGitWrite(repo)
	if err != nil {
		return nil, err
	}
	defer done()
	ctx = withInteractiveGit(ctx)
	run = func(args ...string) (string, error) { return gitWithContext(ctx, gitWriteTimeout, repo, args...) }
	if (route == "git/checkout" || route == "git/cherry-pick" || route == "git/revert") && (r.ExpectedBranch != nil || r.ExpectedHead != nil) {
		current, err := readCheckoutWithContext(ctx, repo, false)
		if err != nil {
			return nil, err
		}
		if err := verifyGitAction(r.GitAction, current, false); err != nil {
			return nil, err
		}
	}
	switch route {
	case "git/checkout":
		if r.Action == "detach" {
			if !validCommitHash(r.Head) {
				return nil, errors.New("Invalid commit")
			}
			return run("switch", "--detach", r.Head)
		}
		if _, err = run("check-ref-format", "--branch", r.BranchName); err != nil || strings.HasPrefix(r.BranchName, "-") {
			return nil, errors.New("Invalid branch name")
		}
		if r.Action == "create-at" {
			if !validCommitHash(r.Head) {
				return nil, errors.New("Invalid commit")
			}
			return run("switch", "-c", r.BranchName, r.Head)
		}
		if r.Action == "create" {
			return run("switch", "-c", r.BranchName)
		}
		return run("switch", "--", r.BranchName)
	case "git/rebase":
		before, err := readCheckout(repo, true)
		if err != nil {
			return nil, err
		}
		if err = verifyGitAction(r.GitAction, before, true); err != nil {
			return nil, err
		}
		if before.Branch == "" || r.Remote == "" || strings.HasPrefix(r.Remote, "-") || !strings.HasPrefix(r.Base, r.Remote+"/") {
			return nil, errors.New("Choose a remote comparison branch")
		}
		baseRef := "refs/remotes/" + r.Base
		if _, err = run("show-ref", "--verify", baseRef); err != nil {
			return nil, errors.New("Comparison branch is unavailable")
		}
		status, err := run("status", "--porcelain")
		if err != nil {
			return nil, err
		}
		if strings.TrimSpace(status) != "" {
			return nil, errors.New("Commit or stash your changes before rebasing")
		}
		if r.RemoteURL != "" {
			if err := verifyFetchURL(ctx, repo, r.Remote, r.RemoteURL); err != nil {
				return nil, err
			}
		}
		if err := fetchRemoteBranch(ctx, repo, r.Remote, strings.TrimPrefix(r.Base, r.Remote+"/")); err != nil {
			return nil, err
		}
		after, err := readCheckoutWithContext(ctx, repo, true)
		if err != nil {
			return nil, err
		}
		if err = verifyGitAction(r.GitAction, after, true); err != nil {
			return nil, err
		}
		out, err := gitWithContext(ctx, gitWriteTimeout, repo, "rebase", baseRef)
		return out, friendlyRemoteError(err)
	case "git/pull", "git/fast-forward", "git/sync":
		before, e := readCheckoutWithContext(ctx, repo, false)
		if e != nil {
			return nil, e
		}
		if before.Branch == "" {
			return nil, errors.New("Check out a branch before pulling")
		}
		if e = rejectDuringAm(repo, "pulling"); e != nil {
			return nil, e
		}
		if e = verifyGitAction(r.GitAction, before, false); e != nil {
			return nil, e
		}
		if route == "git/sync" && (r.Remote == "." || len(r.ExpectedRemoteURLs) == 0) {
			return nil, errors.New("Choose a configured Git remote")
		}
		if r.Remote != "" || r.Destination != "" || route == "git/sync" {
			if e = verifyBranchTarget(ctx, repo, before, r.GitAction, false); e != nil {
				return nil, e
			}
		}
		pull := []string{"pull"}
		switch route {
		case "git/fast-forward":
			pull = append(pull, "--ff-only")
		case "git/sync":
			merges, err := run("rev-list", "--merges", "--max-count=1", "@{upstream}..HEAD", "--")
			if err != nil || strings.TrimSpace(merges) != "" {
				pull = append(pull, "--no-rebase", "--ff", "--no-edit", "--no-squash", "--commit")
			} else {
				pull = append(pull, "--rebase")
			}
		}
		var target []string
		if r.Remote != "" {
			target = []string{"--", r.Remote, "refs/heads/" + r.Destination}
		}
		sshEnv := networkGitExtraEnv(ctx, repo)
		out, e := gitCommand(ctx, gitWriteTimeout, repo, nil, sshEnv, append(pull, target...)...)
		if route == "git/pull" && e != nil && strings.Contains(strings.ToLower(e.Error()), "how to reconcile") {
			out, e = gitCommand(ctx, gitWriteTimeout, repo, nil, sshEnv, append([]string{"pull", "--no-rebase"}, target...)...)
		}
		if e != nil {
			return nil, friendlyRemoteError(e)
		}
		if route != "git/sync" {
			return out, nil
		}
		after, e := readCheckoutWithContext(ctx, repo, false)
		if e != nil {
			return nil, e
		}
		if before.Branch != after.Branch {
			return nil, errors.New("Branch changed during pull")
		}
		if e = verifyBranchTarget(ctx, repo, after, r.GitAction, false); e != nil {
			return nil, fmt.Errorf("Pulled changes, but push failed: %w", e)
		}
		pushed, e := pushBranch(ctx, repo, after, r.Remote, r.Destination, r.ExpectedRemoteURLs)
		if e != nil {
			return nil, withErrorCode(errorCode(e), fmt.Errorf("Pulled changes, but push failed: %w", e))
		}
		return pushed, nil
	case "git/force-with-lease":
		v, e := readCheckoutWithContext(ctx, repo, false)
		if e != nil {
			return nil, e
		}
		if e = verifyGitAction(r.GitAction, v, false); e != nil {
			return nil, e
		}
		lease := rewrittenUpstream(repo)
		if lease == "" || lease != r.Hash {
			return nil, errors.New("The rewritten branch or its upstream changed")
		}
		remote, e := optionalGitWithContext(ctx, repo, "config", "--get", "branch."+v.Branch+".remote")
		if e != nil || remote != r.Remote {
			return nil, errors.New("The upstream remote changed")
		}
		ref, e := optionalGitWithContext(ctx, repo, "config", "--get", "branch."+v.Branch+".merge")
		if e != nil || ref != "refs/heads/"+r.Destination {
			return nil, errors.New("The upstream branch changed")
		}
		return pushBranch(ctx, repo, v, remote, r.Destination, r.ExpectedRemoteURLs, lease)
	case "git/discard-selection":
		return discardSelection(ctx, repo, r)
	case "git/conflict-deletion":
		return reviewConflictDeletion(ctx, repo, r)
	case "git/stage-all", "git/unstage-all":
		v, e := readCheckout(repo, true)
		if e != nil {
			return nil, e
		}
		if e = verifyGitAction(r.GitAction, v, true); e != nil {
			return nil, e
		}
		if r.Paths != nil {
			return updateListedIndexPaths(ctx, repo, route == "git/unstage-all", r.Paths)
		}
		if route == "git/unstage-all" {
			if v.Conflicted {
				return nil, errors.New("Resolve conflicts before unstaging all files")
			}
			if v.Head == "" {
				return run("rm", "--cached", "-r", "--ignore-unmatch", "-f", "--", ".")
			}
			return run("reset", "-q", "--", ".")
		}
		if v.Conflicted {
			return nil, errors.New("Resolve conflicts before staging all files")
		}
		return stageAllFiles(ctx, repo)
	case "git/discard-file":
		v, e := readCheckout(repo, true)
		if e != nil {
			return nil, e
		}
		if e = verifyGitAction(r.GitAction, v, true); e != nil {
			return nil, e
		}
		root, e := os.OpenRoot(repo)
		if e != nil {
			return nil, e
		}
		defer root.Close()
		if e = sidebarPath(root, r.Path, false); e != nil {
			return nil, e
		}
		preview, file, _, e := indexPreview(Query{Repo: repo, Mode: "unstaged", Path: r.Path})
		if e != nil || preview.Hash != r.Hash {
			return nil, errors.New("File changed. Refresh and review it again")
		}
		untracked, e := run("ls-files", "--others", "--exclude-standard", "-z", "--", r.Path)
		if e != nil {
			return nil, e
		}
		if untracked == r.Path+"\x00" {
			return undoableDiscard(repo, []string{r.Path}, func() error { return discardUntracked(ctx, root, r.Path) })
		}
		paths := uniquePaths([]string{file.Path, file.PreviousPath})
		for _, path := range paths {
			if e := validateRestorePath(repo, path); e != nil {
				return nil, e
			}
		}
		return undoableDiscard(repo, paths, func() error { return discardWorktreeFile(repo, paths) })
	case "git/operation/abort", "git/operation/continue", "git/operation/skip":
		op, e := operationName(repo)
		if e != nil || op == "" || op != r.Action {
			return nil, errors.New("Git operation changed")
		}
		action := strings.TrimPrefix(route, "git/operation/")
		if action == "skip" {
			if op == "merge" {
				return nil, errors.New("A merge cannot be skipped")
			}
			current, e := readCheckoutWithContext(ctx, repo, true)
			if e != nil {
				return nil, e
			}
			if e = verifyGitAction(r.GitAction, current, true); e != nil {
				return nil, e
			}
		}
		if e = checkSequencerStep(ctx, repo, op, action); e != nil {
			return nil, e
		}
		out, e := gitCommand(ctx, gitWriteTimeout, repo, nil, []string{"GIT_EDITOR=true"}, op, "--"+action)
		return out, friendlyRemoteError(e)
	case "git/cherry-pick", "git/revert":
		if !validCommitHash(r.Head) {
			return nil, errors.New("Invalid commit")
		}
		out, e := gitCommand(ctx, gitWriteTimeout, repo, nil, []string{"GIT_EDITOR=true"}, strings.TrimPrefix(route, "git/"), r.Head)
		return out, friendlyRemoteError(e)
	}
	return nil, errors.New("Unknown git action")
}

func (a *API) gitAgentAction(ctx context.Context, repo string, r Request) (string, error) {
	cfg, e := a.GetSettings()
	if e != nil {
		return "", e
	}
	prompt := r.Prompt
	if r.Action == "generate" {
		out, e := git(repo, "diff", "--cached", "--no-ext-diff")
		if e != nil {
			return "", e
		}
		if out == "" {
			out, e = git(repo, "diff", "--no-ext-diff")
			if e != nil {
				return "", e
			}
		}
		if len(out) > 48000 {
			out = out[:48000]
		}
		prompt = "Return only a commit message for the following changes. Do not edit files.\n" + cfg.CommitMessageRecipe + "\n" + out
	}
	var t Thread
	if r.Action == "fix" && r.ThreadID != "" {
		snap, err := a.Harness.GetThread(r.ThreadID)
		if err != nil {
			return "", err
		}
		t = snap.Thread
		if t.WorkspaceID != r.WorkspaceID {
			return "", errors.New("Choose a chat in this workspace")
		}
	} else {
		if w, err := a.Harness.db.Workspace(r.WorkspaceID); err == nil {
			if p, err := a.Harness.db.Project(w.ProjectID); err == nil {
				cfg = cfg.ForSpace(p.SpaceID)
			}
		}
		t, e = a.Harness.CreateThread(ThreadCreateRequest{WorkspaceID: r.WorkspaceID, Provider: cfg.Provider, Title: "Source Control"})
	}
	if e != nil {
		return "", e
	}
	_, e = a.Harness.SendThread(ThreadSendRequest{ID: t.ID, Repo: t.Repo, Provider: t.Provider, Prompt: prompt, Attachments: r.Attachments})
	if e != nil {
		return "", e
	}
	if r.Action == "fix" && len(r.Attachments) > 0 {
		return t.ID, nil
	}
	tick := time.NewTicker(400 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-tick.C:
			s, e := a.Harness.GetThread(t.ID)
			if e != nil {
				return "", e
			}
			if s.Thread.Status == "waiting_approval" {
				return "", errors.New("Open Source Control in Sessions to respond to the approval request")
			}
			if len(s.Turns) == 0 || s.Turns[len(s.Turns)-1].Status == "running" {
				continue
			}
			for i := len(s.Items) - 1; i >= 0; i-- {
				if s.Items[i].Kind == "assistant_message" {
					var m struct{ Text string }
					if json.Unmarshal(s.Items[i].Payload, &m) == nil && m.Text != "" {
						return m.Text, nil
					}
				}
			}
			return "", errors.New("Agent finished without a message")
		}
	}
}

type branchChoices struct {
	Refs    []string `json:"refs"`
	Primary string   `json:"primary"`
}

func comparisonBranches(run func(...string) (string, error), remote string) (branchChoices, error) {
	choices := branchChoices{Refs: []string{}}
	out, err := run("for-each-ref", "--sort=refname", "--sort=-committerdate", "--format=%(refname)%09%(refname:short)%09%(symref)", "refs/heads", "refs/remotes")
	if err != nil {
		return choices, err
	}
	available := map[string]bool{}
	for line := range strings.SplitSeq(out, "\n") {
		fields := strings.Split(line, "\t")
		if len(fields) < 2 {
			continue
		}
		if len(fields) > 2 && fields[2] != "" {
			if fields[0] == "refs/remotes/"+remote+"/HEAD" {
				choices.Primary = strings.TrimPrefix(fields[2], "refs/remotes/")
			}
			continue
		}
		choices.Refs = append(choices.Refs, fields[1])
		available[fields[1]] = true
	}
	for _, ref := range []string{choices.Primary, remote + "/main", remote + "/master", "main", "master"} {
		if available[ref] {
			choices.Primary = ref
			return choices, nil
		}
	}
	choices.Primary = "HEAD"
	return choices, nil
}

func updateListedIndexPaths(ctx context.Context, repo string, unstage bool, paths []string) (string, error) {
	if len(paths) == 0 {
		return "", errors.New("Select changed files")
	}
	mode, command := "unstaged", []string{"add", "-A"}
	if unstage {
		mode = "staged"
		if _, headErr := gitWithContext(ctx, 15*time.Second, repo, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"); headErr == nil {
			command = []string{"reset", "-q"}
		} else {
			command = []string{"rm", "--cached", "-r", "--ignore-unmatch", "-f"}
		}
	}
	snapshot, err := Status(Query{Repo: repo, Mode: mode})
	if err != nil {
		return "", err
	}
	available := make(map[string]File, len(snapshot.Files))
	for _, file := range snapshot.Files {
		available[file.Path] = file
	}
	var selected []string
	for _, path := range paths {
		file, ok := available[path]
		if !ok || file.Status == "U" {
			return "", fmt.Errorf("File selection changed: %s", path)
		}
		if !file.Submodule && worktreePathIsDirectory(repo, path) && !unstage {
			return "", fmt.Errorf("Review the directory replacement separately: %s", path)
		}
		selected = append(selected, path)
		if file.PreviousPath != "" {
			selected = append(selected, file.PreviousPath)
		}
	}
	command = append(command, "--pathspec-from-file=-", "--pathspec-file-nul")
	return gitCommand(ctx, gitWriteTimeout, repo, strings.NewReader(strings.Join(selected, "\x00")+"\x00"), nil, command...)
}

type workspaceSummary struct {
	Base    string `json:"base"`
	Ahead   *int   `json:"ahead,omitempty"`
	Behind  *int   `json:"behind,omitempty"`
	Files   int    `json:"files"`
	Added   int    `json:"added"`
	Deleted int    `json:"deleted"`
}

func workspaceGitSummary(ctx context.Context, repo, base string, run func(...string) (string, error)) (workspaceSummary, error) {
	if base == "" {
		upstream, err := run("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}")
		if err == nil {
			base = strings.TrimSpace(upstream)
		} else {
			choices, err := comparisonBranches(run, "origin")
			if err != nil {
				return workspaceSummary{}, err
			}
			if choices.Primary != "HEAD" {
				base = choices.Primary
			}
		}
	}
	summary := workspaceSummary{Base: base}
	args, err := comparison(Query{Repo: repo, Mode: "working"})
	if err != nil {
		return summary, err
	}
	if base != "" {
		ref, err := commitRef(repo, base)
		if err == nil {
			if ancestor, err := run("merge-base", ref, "HEAD"); err == nil {
				args = []string{strings.TrimSpace(ancestor)}
				ahead, behind, err := commitDistance(run, ref, "HEAD")
				if err != nil {
					return summary, err
				}
				summary.Behind, summary.Ahead = &behind, &ahead
			}
		}
	}
	files, err := comparisonFilesWithContext(ctx, repo, args, "working")
	if err != nil {
		return summary, err
	}
	summary.Files = len(files)
	for _, f := range files {
		summary.Added += f.Added
		summary.Deleted += f.Deleted
	}
	return summary, nil
}

type gitHistoryItem struct {
	ID        string `json:"id"`
	Subject   string `json:"subject"`
	Author    string `json:"author"`
	Timestamp int64  `json:"timestamp"`
}

type gitHistory struct {
	Ahead  int              `json:"ahead"`
	Behind int              `json:"behind"`
	Branch bool             `json:"branch"`
	Items  []gitHistoryItem `json:"items"`
}

func commitDistance(run func(...string) (string, error), base, head string) (ahead, behind int, err error) {
	counts, err := run("rev-list", "--left-right", "--count", base+"..."+head, "--")
	if err == nil {
		_, err = fmt.Sscan(counts, &behind, &ahead)
	}
	return ahead, behind, err
}

func readGitHistory(run func(...string) (string, error), base string) (gitHistory, error) {
	history := gitHistory{Items: []gitHistoryItem{}}
	head, err := run("rev-parse", "--verify", "--quiet", "HEAD^{commit}")
	if err != nil || strings.TrimSpace(head) == "" {
		return history, nil
	}
	head = strings.TrimSpace(head)
	args := []string{"log", "-z", "--format=%H%x1f%an%x1f%at%x1f%s", "--max-count=50", head}
	if base != "" && base != "HEAD" {
		resolved, err := run("rev-parse", "--verify", "--quiet", "--end-of-options", base+"^{commit}")
		if err != nil {
			return history, fmt.Errorf("Comparison ref %s is unavailable", base)
		}
		resolved = strings.TrimSpace(resolved)
		if _, err := run("merge-base", resolved, head); err != nil {
			return history, fmt.Errorf("No common ancestor with %s", base)
		}
		history.Ahead, history.Behind, err = commitDistance(run, resolved, head)
		if err != nil {
			return history, err
		}
		if history.Ahead > 0 {
			history.Branch = true
			args = []string{"log", "-z", "--format=%H%x1f%an%x1f%at%x1f%s", "--max-count=100", head, "^" + resolved}
		}
	}
	out, err := run(args...)
	if err != nil {
		return history, err
	}
	for _, record := range strings.Split(out, "\x00") {
		fields := strings.SplitN(strings.TrimLeft(record, "\n"), "\x1f", 4)
		if len(fields) != 4 {
			continue
		}
		at, _ := strconv.ParseInt(fields[2], 10, 64)
		history.Items = append(history.Items, gitHistoryItem{ID: fields[0], Author: fields[1], Timestamp: at * 1000, Subject: fields[3]})
	}
	return history, nil
}

func latestPathCommit(run func(...string) (string, error), base, head, path string) (string, error) {
	if !validCommitHash(head) || (base != "" && !validCommitHash(base)) || path == "" {
		return "", errors.New("Choose a commit range and a file")
	}
	args := []string{"log", "--max-count=1", "--format=%H", head}
	if base != "" {
		args = append(args, "^"+base)
	}
	out, err := run(append(args, "--", path)...)
	return strings.TrimSpace(out), err
}

func validCommitHash(hash string) bool {
	return (len(hash) == 40 || len(hash) == 64) && strings.Trim(hash, "0123456789abcdef") == ""
}

func commitWebBase(repo string) string {
	host, project := remoteRepository(repo)
	switch host {
	case "github.com":
		return "https://github.com/" + project + "/commit/"
	case "gitlab.com":
		return "https://gitlab.com/" + project + "/-/commit/"
	case "bitbucket.org":
		return "https://bitbucket.org/" + project + "/commits/"
	default:
		return ""
	}
}

func commitWebURL(repo, hash string) string {
	base := commitWebBase(repo)
	if base == "" {
		return ""
	}
	return base + hash
}

type gitGraphRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
}

type gitGraphCommit struct {
	ID          string        `json:"id"`
	ParentIDs   []string      `json:"parentIds"`
	Subject     string        `json:"subject"`
	Message     string        `json:"message"`
	Author      string        `json:"author"`
	AuthorEmail string        `json:"authorEmail"`
	Timestamp   int64         `json:"timestamp"`
	Refs        []gitGraphRef `json:"refs"`
}

type gitGraphPage struct {
	Commits []gitGraphCommit `json:"commits"`
	Head    string           `json:"head"`
	Branch  string           `json:"branch"`
	HasMore bool             `json:"hasMore"`
	WebBase string           `json:"webBase,omitempty"`
}

func parseGraphRefs(raw string, remotes map[string]bool) []gitGraphRef {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	parts := strings.Split(raw, ", ")
	refs := make([]gitGraphRef, 0, len(parts))
	for _, part := range parts {
		token := strings.TrimSpace(part)
		if token == "" {
			continue
		}
		if strings.HasPrefix(token, "HEAD -> ") {
			name := strings.TrimSpace(strings.TrimPrefix(token, "HEAD -> "))
			if name != "" {
				refs = append(refs, gitGraphRef{ID: "refs/heads/" + name, Name: name, Kind: "head"})
			}
			continue
		}
		if token == "HEAD" {
			refs = append(refs, gitGraphRef{ID: "HEAD", Name: "HEAD", Kind: "head"})
			continue
		}
		if strings.HasPrefix(token, "tag: ") {
			name := strings.TrimSpace(strings.TrimPrefix(token, "tag: "))
			if name != "" {
				refs = append(refs, gitGraphRef{ID: "refs/tags/" + name, Name: name, Kind: "tag"})
			}
			continue
		}
		if strings.Contains(token, " -> ") {
			continue
		}
		kind := "branch"
		id := "refs/heads/" + token
		if remote, _, ok := strings.Cut(token, "/"); ok && remotes[remote] {
			kind = "remote"
			id = "refs/remotes/" + token
		}
		refs = append(refs, gitGraphRef{ID: id, Name: token, Kind: kind})
	}
	return refs
}

func readGitGraphPage(run func(...string) (string, error), repo, base, search string, offset int) (gitGraphPage, error) {
	page := gitGraphPage{
		Commits: []gitGraphCommit{},
		WebBase: commitWebBase(repo),
	}
	if head, err := run("rev-parse", "--verify", "--quiet", "HEAD^{commit}"); err == nil {
		page.Head = strings.TrimSpace(head)
	}
	if branch, err := run("symbolic-ref", "-q", "HEAD"); err == nil {
		page.Branch = strings.TrimPrefix(strings.TrimSpace(branch), "refs/heads/")
	}
	remotes := map[string]bool{}
	if out, err := run("remote"); err == nil {
		for _, r := range strings.Fields(out) {
			remotes[r] = true
		}
	}
	args := []string{
		"log",
		"--topo-order",
		"--decorate=short",
		"--decorate-refs-exclude=refs/tovvu/*",
		"--decorate-refs-exclude=refs/soviff/*",
		"--format=%x1e%H%x1f%P%x1f%D%x1f%at%x1f%an%x1f%ae%x1f%s%x1f%B",
		"--max-count=101",
		"--skip=" + strconv.Itoa(max(0, offset)),
	}
	query := strings.TrimSpace(search)
	hashMatch := false
	if query != "" && len(query) >= 4 && len(query) <= 64 && strings.Trim(strings.ToLower(query), "0123456789abcdef") == "" {
		if resolved, err := run("rev-parse", "--verify", "--quiet", query+"^{commit}"); err == nil && strings.TrimSpace(resolved) != "" {
			hashMatch = true
			args = []string{
				"log",
				"-1",
				"--decorate=short",
				"--decorate-refs-exclude=refs/tovvu/*",
				"--decorate-refs-exclude=refs/soviff/*",
				"--format=%x1e%H%x1f%P%x1f%D%x1f%at%x1f%an%x1f%ae%x1f%s%x1f%B",
				strings.TrimSpace(resolved),
			}
		}
	}
	if !hashMatch {
		if query != "" {
			args = append(args, "--fixed-strings", "--regexp-ignore-case", "--grep="+query)
		}
		if base == "HEAD" {
			if page.Head == "" {
				return page, nil
			}
			args = append(args, "HEAD")
		} else if base != "" {
			ref, err := commitRef(repo, base)
			if err != nil {
				return page, errors.New("The selected branch is no longer available")
			}
			args = append(args, ref)
		} else {
			args = append(args, "--exclude=refs/tovvu/*", "--exclude=refs/soviff/*", "--all")
			if page.Head != "" {
				args = append(args, "HEAD")
			}
		}
	}
	out, err := run(args...)
	if err != nil {
		return page, err
	}
	for _, record := range strings.Split(out, "\x1e") {
		if strings.TrimSpace(record) == "" {
			continue
		}
		fields := strings.SplitN(record, "\x1f", 8)
		if len(fields) != 8 {
			continue
		}
		parents := strings.Fields(fields[1])
		if parents == nil {
			parents = []string{}
		}
		at, _ := strconv.ParseInt(strings.TrimSpace(fields[3]), 10, 64)
		page.Commits = append(page.Commits, gitGraphCommit{
			ID:          strings.TrimSpace(fields[0]),
			ParentIDs:   parents,
			Refs:        parseGraphRefs(fields[2], remotes),
			Timestamp:   at * 1000,
			Author:      fields[4],
			AuthorEmail: fields[5],
			Subject:     fields[6],
			Message:     strings.TrimRight(fields[7], "\r\n"),
		})
	}
	if !hashMatch && len(page.Commits) > 100 {
		page.HasMore = true
		page.Commits = page.Commits[:100]
	}
	return page, nil
}
