package api

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestrator"
	dbstore "github.com/stormhop/soviff/apps/desktop/internal/store"
)

type ThreadFinishPreview struct {
	TargetBranch         string   `json:"targetBranch"`
	ExpectedHead         string   `json:"expectedHead"`
	CommitsAhead         int      `json:"commitsAhead"`
	DirtyFiles           []string `json:"dirtyFiles"`
	IgnoredFiles         []string `json:"ignoredFiles"`
	MergeBlockedReason   string   `json:"mergeBlockedReason"`
	KeepBlockedReason    string   `json:"keepBlockedReason"`
	DiscardBlockedReason string   `json:"discardBlockedReason"`
	Targets              []string `json:"targets"`
	PendingAction        string   `json:"pendingAction"`
	LossToken            string   `json:"lossToken"`
	targetHead           string
}

type ThreadFinishRequest struct {
	ID           string `json:"id"`
	Action       string `json:"action"`
	TargetBranch string `json:"targetBranch"`
	ExpectedHead string `json:"expectedHead"`
	LossToken    string `json:"lossToken"`
}

func (h *Harness) lockThreadGitLocked(threadID string, thread model.Thread, verb string) (func(), error) {
	if h.closed {
		return nil, errors.New("Agent harness is shutting down")
	}
	if _, running := h.active[threadID]; running || orchestrator.IsActiveStatus(thread.Status) {
		return nil, fmt.Errorf("Stop the active run before %s this thread", verb)
	}
	if thread.Worktree != "" && thread.WorkspaceID != "" {
		count, err := h.db.WorkspaceChatCount(thread.WorkspaceID)
		if err != nil {
			return nil, err
		}
		if count > 1 {
			return nil, errors.New("This checkout is shared with another chat")
		}
	}
	workspaces := slices.Compact([]string{thread.Repo, threadWorkspace(thread)})
	if thread.IsProjectless() {
		workspaces = []string{h.chatDirectory(thread)}
	}
	for activeID, workspace := range h.occupiedCheckouts() {
		if slices.Contains(workspaces, workspace) {
			return nil, fmt.Errorf("Wait for thread %s to finish before %s this thread", activeID, verb)
		}
	}
	for i, workspace := range workspaces {
		if _, busy := h.gitWrites.LoadOrStore(workspace, true); busy {
			for _, key := range workspaces[:i] {
				h.gitWrites.Delete(key)
			}
			return nil, errors.New("A Git operation is already in progress in this checkout")
		}
	}
	h.wg.Add(1)
	return func() {
		for _, workspace := range workspaces {
			h.gitWrites.Delete(workspace)
		}
		h.wg.Done()
	}, nil
}

func registeredTaskWorktree(t Thread, removingBranch bool) (bool, error) {
	output, err := git(t.Repo, "worktree", "list", "--porcelain", "-z")
	if err != nil {
		return false, err
	}
	registered := false
	for _, entry := range strings.Split(output, "\x00\x00") {
		fields := strings.Split(entry, "\x00")
		path, ok := strings.CutPrefix(fields[0], "worktree ")
		if !ok {
			continue
		}
		path = filepath.FromSlash(path)
		onBranch := slices.Contains(fields[1:], "branch refs/heads/"+t.Branch)
		if path == t.Worktree {
			if !onBranch {
				return false, fmt.Errorf("Worktree %s is no longer on branch %s", path, t.Branch)
			}
			registered = true
		} else if onBranch && removingBranch {
			return false, fmt.Errorf("Branch %s is checked out at %s", t.Branch, path)
		}
	}
	return registered, nil
}

func cleanupTaskFiles(t Thread, pending model.FinishCleanup, removeBranch bool) error {
	registered, err := registeredTaskWorktree(t, removeBranch)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(t.Worktree); err == nil {
		if !registered {
			return fmt.Errorf("Directory %s is no longer the registered task worktree", t.Worktree)
		}
		if err := validateTaskWorktree(t.Repo, t.Worktree, t.Branch, t.BaseCommit); err != nil {
			return err
		}
		head, err := commitRef(t.Worktree, "HEAD")
		if err != nil {
			return err
		}
		if head != pending.ExpectedHead {
			return errors.New("Task worktree HEAD changed before cleanup")
		}
		if err := checkFinishGitOperation(t.Worktree); err != nil {
			return err
		}
		if pending.Action == "delete" {
			files, err := git(t.Worktree, "status", "--porcelain", "--untracked-files=all", "--ignored=matching", "--ignore-submodules=none")
			if err != nil {
				return err
			}
			if files != "" {
				return errors.New("Open Review and resolve worktree files before deleting the thread")
			}
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	if registered {
		args := []string{"worktree", "remove"}
		if pending.Action == "discard" {
			args = append(args, "--force")
		}
		if _, err := git(t.Repo, append(args, t.Worktree)...); err != nil {
			return fmt.Errorf("Worktree remains at %s: %w", t.Worktree, err)
		}
	}
	if !removeBranch {
		head, err := branchHead(t.Repo, t.Branch)
		if err != nil {
			return fmt.Errorf("Could not verify the retained branch %s: %w", t.Branch, err)
		}
		if head != pending.ExpectedHead {
			return fmt.Errorf("Worktree removed, but branch %s moved during cleanup", t.Branch)
		}
		return nil
	}
	ref := "refs/heads/" + t.Branch
	if _, err := git(t.Repo, "symbolic-ref", "--quiet", ref); err == nil {
		return fmt.Errorf("Branch %s is now a symbolic ref and was kept", t.Branch)
	}
	refs, err := git(t.Repo, "for-each-ref", "--format=%(refname)", ref)
	if err != nil || !slices.Contains(strings.Split(strings.TrimSpace(refs), "\n"), ref) {
		return err
	}
	if registered, err := registeredTaskWorktree(t, true); err != nil {
		return err
	} else if registered {
		return fmt.Errorf("Branch %s is still checked out in its worktree", t.Branch)
	}
	if pending.Action == "merge" {
		if err := ensureMergedTaskBranch(t, pending); err != nil {
			return err
		}
	}
	if _, err := git(t.Repo, "update-ref", "--no-deref", "-d", ref, pending.ExpectedHead); err != nil {
		return fmt.Errorf("Worktree removed, branch %s remains: %w", t.Branch, err)
	}
	return nil
}

func (h *Harness) PreviewThreadFinish(id, targetBranch string) (ThreadFinishPreview, error) {
	h.mu.Lock()
	if h.closed || h.db == nil {
		h.mu.Unlock()
		return ThreadFinishPreview{}, errors.New("Thread store is unavailable")
	}
	h.wg.Add(1)
	db := h.db
	h.mu.Unlock()
	defer h.wg.Done()
	snap, err := db.GetThread(id)
	if errors.Is(err, dbstore.ErrNotFound) {
		return ThreadFinishPreview{}, errors.New("Thread not found")
	}
	if err != nil {
		return ThreadFinishPreview{}, err
	}
	return h.threadFinishPreview(snap, targetBranch, true), nil
}

func (p ThreadFinishPreview) blocked(reason string) ThreadFinishPreview {
	p.MergeBlockedReason = reason
	p.KeepBlockedReason = reason
	p.DiscardBlockedReason = reason
	return p
}

func (h *Harness) threadFinishPreview(snap model.ThreadSnapshot, target string, checkLocks bool) ThreadFinishPreview {
	t := snap.Thread
	p := ThreadFinishPreview{DirtyFiles: []string{}, IgnoredFiles: []string{}, Targets: []string{}, TargetBranch: target}
	if t.Outcome != "" {
		return p.blocked("This thread has already been finished")
	}
	if t.Worktree == "" || t.Branch == "" {
		return p.blocked("This thread has no isolated worktree")
	}
	pending := t.FinishCleanup
	if pending != nil {
		p.PendingAction, p.TargetBranch, p.ExpectedHead = pending.Action, pending.TargetBranch, pending.ExpectedHead
		if pending.Action == "delete" {
			return p.blocked("Retry Delete to finish removing this thread")
		}
	} else if target == "" {
		p.TargetBranch = t.TargetBranch
	}
	branches, err := localBranchNames(t.Repo)
	if err != nil {
		return p.blocked(err.Error())
	}
	p.Targets = slices.DeleteFunc(branches, func(branch string) bool { return branch == t.Branch })
	if p.TargetBranch == t.Branch {
		return p.blocked("A task branch cannot be its own target")
	}
	countBase := t.BaseCommit
	if slices.Contains(p.Targets, p.TargetBranch) {
		countBase, err = branchHead(t.Repo, p.TargetBranch)
		if err != nil {
			return p.blocked(err.Error())
		}
		p.targetHead = countBase
	} else if p.TargetBranch == "" {
		p.MergeBlockedReason = "Choose a target branch"
	} else {
		p.MergeBlockedReason = "Target branch is unavailable: " + p.TargetBranch
	}
	if pending != nil {
		p.targetHead = pending.TargetHead
	}
	head, err := branchHead(t.Repo, t.Branch)
	if err == nil {
		if pending != nil && head != pending.ExpectedHead {
			return p.blocked("Task branch HEAD changed after the preview")
		}
		p.ExpectedHead = head
	} else if pending == nil || pending.Action == "keep" {
		return p.blocked("Task branch is unavailable: " + err.Error())
	}
	if orchestrator.IsActiveStatus(t.Status) || len(snap.Queue) > 0 {
		return p.blocked("Stop the active run and clear the queue before finishing this thread")
	}
	if checkLocks {
		h.mu.Lock()
		_, running := h.active[t.ID]
		for _, ws := range h.occupiedCheckouts() {
			running = running || ws == t.Repo || ws == t.Worktree
		}
		_, sourceBusy := h.gitWrites.Load(t.Repo)
		_, taskBusy := h.gitWrites.Load(t.Worktree)
		h.mu.Unlock()
		if running || sourceBusy || taskBusy {
			return p.blocked("Wait for the current agent or Git operation to finish")
		}
	}
	if err := checkFinishGitOperation(t.Repo); err != nil {
		return p.blocked(err.Error())
	}
	if _, err := os.Lstat(t.Worktree); err == nil {
		if err := validateTaskWorktree(t.Repo, t.Worktree, t.Branch, t.BaseCommit); err != nil {
			return p.blocked(err.Error())
		}
		if err := checkFinishGitOperation(t.Worktree); err != nil {
			return p.blocked(err.Error())
		}
		p.DirtyFiles, p.IgnoredFiles, p.LossToken, err = inspectWorktreeLosses(t, p.ExpectedHead, p.targetHead)
		if err != nil {
			return p.blocked(err.Error())
		}
	} else if os.IsNotExist(err) && pending != nil {
		p.LossToken = pending.LossToken
	} else {
		return p.blocked("Task worktree is unavailable: " + err.Error())
	}
	if head != "" {
		count, err := git(t.Repo, "rev-list", "--count", countBase+".."+head)
		if err != nil {
			return p.blocked("Could not count task commits: " + err.Error())
		}
		p.CommitsAhead, err = strconv.Atoi(strings.TrimSpace(count))
		if err != nil {
			return p.blocked(err.Error())
		}
	}
	if len(p.DirtyFiles) > 0 {
		p.MergeBlockedReason = "Open Review and resolve the uncommitted changes first"
		p.KeepBlockedReason = p.MergeBlockedReason
	} else if p.MergeBlockedReason == "" {
		if p.PendingAction == "merge" {
			if err := ensureMergedTaskBranch(t, *pending); err != nil {
				p.MergeBlockedReason = err.Error()
			}
		} else {
			p.MergeBlockedReason = sourceCheckoutMergeBlock(t.Repo, p.TargetBranch, p.targetHead)
		}
	}
	return p
}

func inspectWorktreeLosses(t Thread, head, targetHead string) ([]string, []string, string, error) {
	status, err := git(t.Worktree, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored", "--no-renames", "--ignore-submodules=none")
	if err != nil {
		return nil, nil, "", err
	}
	dirty, ignored := []string{}, []string{}
	fingerprint := sha256.New()
	fmt.Fprintf(fingerprint, "%s\x00%s\x00%s\x00%s", t.ID, head, targetHead, status)
	for _, entry := range strings.Split(status, "\x00") {
		if len(entry) < 4 {
			continue
		}
		name := entry[3:]
		if entry[:2] == "!!" {
			ignored = append(ignored, name)
		} else {
			dirty = append(dirty, name)
		}
		info, err := os.Lstat(filepath.Join(t.Worktree, filepath.FromSlash(name)))
		if os.IsNotExist(err) && strings.Contains(entry[:2], "D") {
			continue
		}
		if err != nil {
			return nil, nil, "", fmt.Errorf("Inspect %s: %w", name, err)
		}
		fmt.Fprintf(fingerprint, "%s\x00%d %d %d\x00", name, info.Mode(), info.Size(), info.ModTime().UnixNano())
	}
	slices.Sort(dirty)
	slices.Sort(ignored)
	return dirty, ignored, hex.EncodeToString(fingerprint.Sum(nil)), nil
}

func branchHead(repo, branch string) (string, error) {
	if branch == "" {
		return "", errors.New("Task branch is unavailable")
	}
	head, err := git(repo, "rev-parse", "--verify", "refs/heads/"+branch+"^{commit}")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(head), nil
}

func localBranchNames(repo string) ([]string, error) {
	output, err := git(repo, "for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads")
	if err != nil {
		return nil, err
	}
	branches := strings.Split(strings.TrimSpace(output), "\n")
	if len(branches) == 1 && branches[0] == "" {
		return []string{}, nil
	}
	sort.Strings(branches)
	return branches, nil
}

func sourceCheckoutMergeBlock(repo, targetBranch, targetHead string) string {
	current, err := git(repo, "symbolic-ref", "--quiet", "HEAD")
	if err != nil {
		return "Merge requires the source checkout to have a branch checked out"
	}
	if strings.TrimSpace(current) != "refs/heads/"+targetBranch {
		return "Merge requires the target branch to be checked out in the source checkout"
	}
	head, err := git(repo, "rev-parse", "HEAD")
	if err != nil {
		return "Could not inspect the source checkout HEAD: " + err.Error()
	}
	if strings.TrimSpace(head) != targetHead {
		return "The checked out target branch HEAD changed"
	}
	status, err := git(repo, "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none")
	if err != nil {
		return "Could not inspect the source checkout: " + err.Error()
	}
	if status != "" {
		return "Commit or discard source checkout changes before merging"
	}
	return ""
}

func checkFinishGitOperation(repo string) error {
	dir, err := git(repo, "rev-parse", "--absolute-git-dir")
	if err != nil {
		return err
	}
	for _, marker := range []string{"MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer", "BISECT_START", "index.lock", "HEAD.lock"} {
		if _, err := os.Lstat(filepath.Join(strings.TrimSpace(dir), marker)); err == nil {
			return fmt.Errorf("Finish the Git operation in %s first (%s)", repo, marker)
		} else if !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}

func (h *Harness) FinishThread(req ThreadFinishRequest) (Thread, error) {
	outcome := map[string]string{"merge": "merged", "keep": "kept", "discard": "discarded"}[req.Action]
	if outcome == "" || req.ExpectedHead == "" {
		return Thread{}, errors.New("Choose a finish action and confirm its previewed HEAD")
	}
	h.mu.Lock()
	snap, err := h.GetThread(req.ID)
	if err != nil {
		h.mu.Unlock()
		return Thread{}, err
	}
	t := snap.Thread
	if t.Outcome != "" {
		h.mu.Unlock()
		if t.Outcome == outcome {
			return t, nil
		}
		return Thread{}, errors.New("This thread has already been finished")
	}
	release, err := h.lockThreadGitLocked(t.ID, t, "finishing")
	h.mu.Unlock()
	if err != nil {
		return Thread{}, err
	}
	defer release()
	if prior := t.FinishCleanup; prior != nil {
		if prior.Action != req.Action || (req.TargetBranch != "" && prior.TargetBranch != req.TargetBranch) {
			return Thread{}, fmt.Errorf("Retry the pending %s operation with its original target", prior.Action)
		}
	}
	p := h.threadFinishPreview(snap, req.TargetBranch, false)
	blocked := map[string]string{"merge": p.MergeBlockedReason, "keep": p.KeepBlockedReason, "discard": p.DiscardBlockedReason}
	if reason := blocked[req.Action]; reason != "" {
		return Thread{}, errors.New(reason)
	}
	if req.ExpectedHead != p.ExpectedHead {
		return Thread{}, errors.New("Task branch HEAD changed after the preview")
	}
	if req.LossToken == "" && (req.Action == "discard" || len(p.IgnoredFiles) > 0) {
		return Thread{}, errors.New("Review the files that will be removed and confirm this operation")
	}
	if req.LossToken != "" && req.LossToken != p.LossToken {
		return Thread{}, errors.New("The loss list changed after the preview. Review it and confirm again")
	}
	pending := model.FinishCleanup{Action: req.Action, TargetBranch: p.TargetBranch, ExpectedHead: p.ExpectedHead, TargetHead: p.targetHead, LossToken: p.LossToken}
	if req.Action == "merge" {
		if t.FinishCleanup == nil {
			if err := mergeTaskBranch(t, pending); err != nil {
				return Thread{}, err
			}
		}
		if err := ensureMergedTaskBranch(t, pending); err != nil {
			return Thread{}, err
		}
	}
	if _, _, err := h.db.UpdateThread(t.ID, func(row *Thread) error {
		row.FinishCleanup = &pending
		return nil
	}); err != nil {
		return Thread{}, fmt.Errorf("Could not record cleanup. Worktree %s and branch %s remain: %w", t.Worktree, t.Branch, err)
	}
	if err := confirmCleanupLossList(t, pending); err != nil {
		return Thread{}, err
	}
	if err := cleanupTaskFiles(t, pending, req.Action != "keep"); err != nil {
		return Thread{}, fmt.Errorf("Retry %s cleanup for worktree %s and branch %s: %w", req.Action, t.Worktree, t.Branch, err)
	}
	finished, _, err := h.db.UpdateThread(t.ID, func(row *Thread) error {
		row.TargetBranch = pending.TargetBranch
		row.Outcome = outcome
		row.Archived = true
		row.Worktree = ""
		row.FinishCleanup = nil
		return nil
	})
	if err != nil {
		return Thread{}, fmt.Errorf("Git cleanup completed. Retry Finish to save the thread: %w", err)
	}
	h.pool.Evict(req.ID)
	return finished, nil
}

func confirmCleanupLossList(thread model.Thread, pending model.FinishCleanup) error {
	if thread.Worktree == "" {
		return nil
	}
	if _, err := os.Lstat(thread.Worktree); os.IsNotExist(err) {
		return nil
	} else if err != nil {
		return err
	}
	_, _, current, err := inspectWorktreeLosses(thread, pending.ExpectedHead, pending.TargetHead)
	if err != nil {
		return err
	}
	if current != pending.LossToken {
		return errors.New("The worktree loss list changed during finish. Review and confirm the updated list")
	}
	return nil
}

func mergeTaskBranch(thread model.Thread, pending model.FinishCleanup) error {
	if pending.TargetBranch == "" || pending.ExpectedHead == "" || pending.TargetHead == "" {
		return errors.New("Merge metadata is incomplete")
	}
	if err := checkFinishGitOperation(thread.Repo); err != nil {
		return err
	}
	if reason := sourceCheckoutMergeBlock(thread.Repo, pending.TargetBranch, pending.TargetHead); reason != "" {
		return errors.New(reason)
	}
	base, err := git(thread.Repo, "merge-base", pending.TargetHead, pending.ExpectedHead)
	if err != nil {
		return fmt.Errorf("Branches have no common ancestor: %w", err)
	}
	base = strings.TrimSpace(base)
	if base == pending.ExpectedHead {
		return nil
	}
	fastForward := base == pending.TargetHead
	_, ffErr := gitWithTimeout(gitWriteTimeout, thread.Repo, "merge", "--ff-only", "--no-squash", "--commit", "--no-overwrite-ignore", pending.ExpectedHead)
	if ffErr == nil {
		return nil
	}
	if fastForward || !strings.Contains(ffErr.Error(), "Not possible to fast-forward") {
		return fmt.Errorf("Fast-forward merge failed: %w", ffErr)
	}
	_, err = gitWithTimeout(gitWriteTimeout, thread.Repo, "merge", "--no-ff", "--no-squash", "--commit", "--no-edit", "--no-overwrite-ignore", pending.ExpectedHead)
	if err == nil {
		return nil
	}
	conflicts, conflictErr := mergeConflictFiles(thread.Repo)
	mergeHead, mergeHeadErr := git(thread.Repo, "rev-parse", "--verify", "--quiet", "MERGE_HEAD")
	if mergeHeadErr == nil && strings.TrimSpace(mergeHead) == pending.ExpectedHead {
		_, abortErr := gitWithTimeout(gitWriteTimeout, thread.Repo, "merge", "--abort")
		if abortErr != nil {
			return fmt.Errorf("Merge failed (%v), and abort failed (%v). Conflicting files: %s", err, abortErr, strings.Join(conflicts, ", "))
		}
	}
	if conflictErr != nil {
		return fmt.Errorf("Merge failed (%v); inspect conflicted files: %w", err, conflictErr)
	}
	if len(conflicts) > 0 {
		return fmt.Errorf("Merge conflict in: %s", strings.Join(conflicts, ", "))
	}
	return fmt.Errorf("Merge failed: %w", err)
}

func ensureMergedTaskBranch(thread model.Thread, pending model.FinishCleanup) error {
	targetHead, err := branchHead(thread.Repo, pending.TargetBranch)
	if err != nil {
		return fmt.Errorf("Target branch is unavailable during cleanup: %w", err)
	}
	merged, err := isAncestor(thread.Repo, pending.ExpectedHead, targetHead)
	if err != nil {
		return fmt.Errorf("Verify completed merge: %w", err)
	}
	if !merged {
		return errors.New("The task commit is no longer included in the target branch. Worktree and task branch remain")
	}
	return nil
}

func isAncestor(repo, ancestor, descendant string) (bool, error) {
	mergeBase, err := git(repo, "merge-base", ancestor, descendant)
	if err != nil {
		return false, err
	}
	return strings.TrimSpace(mergeBase) == ancestor, nil
}

func mergeConflictFiles(repo string) ([]string, error) {
	output, err := git(repo, "diff", "--name-only", "--diff-filter=U", "-z")
	if err != nil {
		return nil, err
	}
	files := []string{}
	for _, path := range strings.Split(output, "\x00") {
		if path != "" {
			files = append(files, path)
		}
	}
	sort.Strings(files)
	return slices.Compact(files), nil
}
