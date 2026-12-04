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
	for _, candidate := range []struct{ name, file string }{{"rebase", "rebase-merge"}, {"rebase", "rebase-apply"}, {"merge", "MERGE_HEAD"}, {"cherry-pick", "CHERRY_PICK_HEAD"}, {"revert", "REVERT_HEAD"}} {
		if _, err := os.Stat(filepath.Join(dir, candidate.file)); err == nil {
			return candidate.name, nil
		} else if !os.IsNotExist(err) {
			return "", err
		}
	}
	return "", nil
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
	upstream, e := git(repo, "rev-parse", "--verify", "@{upstream}")
	if e != nil {
		return ""
	}
	upstream = strings.TrimSpace(upstream)
	old, e := git(repo, "rev-parse", "--verify", "@{1}")
	if e != nil || strings.TrimSpace(old) != upstream {
		return ""
	}
	reason, e := git(repo, "reflog", "show", "-1", "--format=%gs", "HEAD")
	if e != nil {
		return ""
	}
	if strings.HasPrefix(reason, "commit (amend):") || strings.HasPrefix(reason, "rebase (finish)") {
		return upstream
	}
	return ""
}

func (a *API) sidebarGit(ctx context.Context, repo, route string, r Request) (any, error) {
	run := func(args ...string) (string, error) { return gitWithContext(ctx, 30*time.Second, repo, args...) }
	switch route {
	case "git/branches":
		if r.Action == "compare" {
			return comparisonBranches(run, r.Remote)
		}
		out, e := run("for-each-ref", "--format=%(refname:short)", "refs/heads")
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
			host, project := remoteRepository(repo)
			var webURL string
			switch host {
			case "github.com":
				webURL = "https://github.com/" + project + "/commit/" + hash
			case "gitlab.com":
				webURL = "https://gitlab.com/" + project + "/-/commit/" + hash
			case "bitbucket.org":
				webURL = "https://bitbucket.org/" + project + "/commits/" + hash
			}
			return map[string]string{"message": strings.TrimRight(body, "\r\n"), "url": webURL}, nil
		}
		if r.Action == "branch" {
			args := []string{"log", "--oneline", "-40", "HEAD"}
			if r.Base != "" && !strings.HasPrefix(r.Base, "-") {
				args = append(args, "^"+r.Base)
			}
			return run(args...)
		}
		args := []string{"log", "--all", "--graph", "--decorate", "--format=%x09%H%x09%D%x09%s"}
		if r.Action == "page" {
			args = []string{"log", "--all", "--graph", "--decorate=short", "--format=%x09%H%x09%D%x09%at%x09%an%x1f%s", "--max-count=101", "--skip=" + strconv.Itoa(max(0, r.Offset))}
			if r.Base != "" {
				ref, err := commitRef(repo, r.Base)
				if err != nil {
					return nil, err
				}
				args[1] = ref
			}
			if query := strings.TrimSpace(r.Search); query != "" {
				args = append(args, "--fixed-strings", "--regexp-ignore-case", "--grep="+query)
			}
		} else {
			args = append(args, "--max-count=200")
		}
		return run(args...)
	case "git/history":
		return readGitHistory(run, r.Base)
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
		files, err := comparisonFiles(repo, args, "working")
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
	switch route {
	case "git/checkout":
		if r.Action == "detach" {
			if len(r.Head) != 40 || strings.Trim(r.Head, "0123456789abcdef") != "" {
				return nil, errors.New("Invalid commit")
			}
			return run("switch", "--detach", r.Head)
		}
		if _, err = run("check-ref-format", "--branch", r.BranchName); err != nil || strings.HasPrefix(r.BranchName, "-") {
			return nil, errors.New("Invalid branch name")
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
		if _, err = gitWithContext(ctx, 2*time.Minute, repo, "fetch", "--", r.Remote); err != nil {
			return nil, friendlyRemoteError(err)
		}
		after, err := readCheckout(repo, true)
		if err != nil {
			return nil, err
		}
		if err = verifyGitAction(r.GitAction, after, true); err != nil {
			return nil, err
		}
		return gitWithContext(ctx, 2*time.Minute, repo, "rebase", baseRef)
	case "git/pull", "git/fast-forward", "git/sync":
		before, e := readCheckout(repo, false)
		if e != nil {
			return nil, e
		}
		if e = verifyGitAction(r.GitAction, before, false); e != nil {
			return nil, e
		}
		pull := []string{"pull"}
		switch route {
		case "git/fast-forward":
			pull = append(pull, "--ff-only")
		case "git/sync":
			pull = append(pull, "--rebase")
		}
		out, e := gitWithContext(ctx, 2*time.Minute, repo, pull...)
		if route == "git/pull" && e != nil && strings.Contains(strings.ToLower(e.Error()), "how to reconcile") {
			out, e = gitWithContext(ctx, 2*time.Minute, repo, "pull", "--no-rebase")
		}
		if e != nil || route != "git/sync" {
			return out, e
		}
		after, e := readCheckout(repo, false)
		if e != nil {
			return nil, e
		}
		if before.Branch != after.Branch {
			return nil, errors.New("Branch changed during pull")
		}
		return pushBranch(ctx, repo, after, r.Remote, r.Destination, r.ExpectedRemoteURLs)
	case "git/force-with-lease":
		v, e := readCheckout(repo, false)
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
		remote, e := optionalGit(repo, "config", "--get", "branch."+v.Branch+".remote")
		if e != nil || remote != r.Remote {
			return nil, errors.New("The upstream remote changed")
		}
		ref, e := optionalGit(repo, "config", "--get", "branch."+v.Branch+".merge")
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
			return run("reset", "-q", "--", ".")
		}
		if v.Conflicted {
			return nil, errors.New("Resolve conflicts before staging all files")
		}
		return run("add", "-A", "--", ".")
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
		preview, _, _, e := indexPreview(Query{Repo: repo, Mode: "unstaged", Path: r.Path})
		if e != nil || preview.Hash != r.Hash {
			return nil, errors.New("File changed. Refresh and review it again")
		}
		untracked, e := run("ls-files", "--others", "--exclude-standard", "-z", "--", r.Path)
		if e != nil {
			return nil, e
		}
		if untracked == r.Path+"\x00" {
			return true, root.Remove(r.Path)
		}
		return run("restore", "--worktree", "--", r.Path)
	case "git/operation/abort", "git/operation/continue":
		op, e := operationName(repo)
		if e != nil || op == "" || op != r.Action {
			return nil, errors.New("Git operation changed")
		}
		return gitCommand(ctx, time.Minute, repo, nil, []string{"GIT_EDITOR=true"}, op, "--"+strings.TrimPrefix(route, "git/operation/"))
	case "git/cherry-pick", "git/revert":
		if len(r.Head) != 40 || strings.Trim(r.Head, "0123456789abcdef") != "" {
			return nil, errors.New("Invalid commit")
		}
		return gitCommand(ctx, time.Minute, repo, nil, []string{"GIT_EDITOR=true"}, strings.TrimPrefix(route, "git/"), r.Head)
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
	out, err := run("for-each-ref", "--format=%(refname)%09%(refname:short)%09%(symref)", "refs/heads", "refs/remotes")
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
		mode, command = "staged", []string{"reset", "-q"}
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
		if worktreePathIsDirectory(repo, path) && !unstage {
			return "", fmt.Errorf("Review the directory replacement separately: %s", path)
		}
		selected = append(selected, path)
		if file.PreviousPath != "" {
			selected = append(selected, file.PreviousPath)
		}
	}
	command = append(command, "--pathspec-from-file=-", "--pathspec-file-nul")
	return gitCommand(ctx, 30*time.Second, repo, strings.NewReader(strings.Join(selected, "\x00")+"\x00"), nil, command...)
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
		counts, err := run("rev-list", "--left-right", "--count", resolved+"..."+head)
		if err != nil {
			return history, err
		}
		if _, err := fmt.Sscan(counts, &history.Behind, &history.Ahead); err != nil {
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
