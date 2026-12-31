package api

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"golang.org/x/sync/errgroup"
)

type codedError struct {
	code string
	err  error
}

func (e codedError) Error() string {
	return e.err.Error()
}

func (e codedError) Unwrap() error {
	return e.err
}

func withErrorCode(code string, err error) error {
	if err == nil || code == "" {
		return err
	}
	return codedError{code: code, err: err}
}

func errorCode(err error) string {
	var coded codedError
	if errors.As(err, &coded) {
		return coded.code
	}
	return ""
}

type checkoutVersion struct {
	Branch     string `json:"branch"`
	Head       string `json:"head"`
	IndexTree  string `json:"indexTree"`
	Conflicted bool   `json:"conflicted"`
}

type publishState struct {
	DeferredCounts bool                    `json:"deferredCounts,omitempty"`
	HiddenFiles    int                     `json:"hiddenFiles,omitempty"`
	ConflictFiles  map[string]conflictFile `json:"conflictFiles,omitempty"`
	RewriteLease   string                  `json:"rewriteLease,omitempty"`
	checkoutVersion
	Repo            string              `json:"repo"`
	Author          string              `json:"author"`
	Staged          []File              `json:"staged"`
	Unstaged        []File              `json:"unstaged"`
	Remotes         []string            `json:"remotes"`
	RemoteURLs      map[string][]string `json:"remoteURLs"`
	FetchURLs       map[string]string   `json:"fetchURLs"`
	TrackingRemotes []string            `json:"trackingRemotes,omitempty"`
	UpstreamGone    bool                `json:"upstreamGone,omitempty"`
	UpstreamRemote  string              `json:"upstreamRemote"`
	UpstreamBranch  string              `json:"upstreamBranch"`
	Ahead           *int                `json:"ahead,omitempty"`
	Behind          *int                `json:"behind,omitempty"`
	PreferredRemote string              `json:"preferredRemote"`
}

func optionalGit(repo string, args ...string) (string, error) {
	return optionalGitWithContext(context.Background(), repo, args...)
}

func optionalGitWithContext(ctx context.Context, repo string, args ...string) (string, error) {
	out, err := gitWithContext(ctx, 15*time.Second, repo, args...)
	var exit *exec.ExitError
	if errors.As(err, &exit) && exit.ExitCode() == 1 {
		return "", nil
	}
	return strings.TrimSpace(out), err
}

func stagedTree(repo string) (string, error) {
	return stagedTreeWithContext(context.Background(), repo)
}

func stagedTreeWithContext(ctx context.Context, repo string) (string, error) {
	name, err := gitWithContext(ctx, 15*time.Second, repo, "rev-parse", "--path-format=absolute", "--git-path", "index")
	if err != nil {
		return "", err
	}
	return stagedTreeFromIndexWithContext(ctx, repo, strings.TrimSuffix(name, "\n"))
}

func stagedTreeFromIndex(repo, path string) (string, error) {
	return stagedTreeFromIndexWithContext(context.Background(), repo, path)
}

func stagedTreeFromIndexWithContext(ctx context.Context, repo, path string) (string, error) {
	data, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		return "", err
	}
	dir, err := os.MkdirTemp("", "soviff-staged-tree-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	index := filepath.Join(dir, "index")
	if data != nil {
		if err := os.WriteFile(index, data, 0600); err != nil {
			return "", err
		}
	}
	return gitCommand(ctx, 15*time.Second, repo, nil, []string{"GIT_INDEX_FILE=" + index}, "write-tree")
}

func readCheckout(repo string, withIndex bool) (checkoutVersion, error) {
	return readCheckoutWithContext(context.Background(), repo, withIndex)
}

func readCheckoutWithContext(ctx context.Context, repo string, withIndex bool) (checkoutVersion, error) {
	var v checkoutVersion
	var group errgroup.Group
	var ref string
	group.Go(func() error {
		var err error
		ref, err = optionalGitWithContext(ctx, repo, "symbolic-ref", "--quiet", "HEAD")
		return err
	})
	group.Go(func() error {
		var err error
		v.Head, err = optionalGitWithContext(ctx, repo, "rev-parse", "--quiet", "--verify", "HEAD^{commit}")
		return err
	})
	if err := group.Wait(); err != nil {
		return v, err
	}
	v.Branch = strings.TrimPrefix(ref, "refs/heads/")
	if !withIndex {
		return v, nil
	}
	tree, err := stagedTreeWithContext(ctx, repo)
	if err != nil {
		unmerged, conflictErr := gitWithContext(ctx, 15*time.Second, repo, "ls-files", "--unmerged", "-z")
		if conflictErr != nil || unmerged == "" {
			return v, fmt.Errorf("Read the staged tree: %w", err)
		}
		index, err := gitWithContext(ctx, 15*time.Second, repo, "rev-parse", "--path-format=absolute", "--git-path", "index")
		if err != nil {
			return v, err
		}
		f, err := os.Open(strings.TrimSuffix(index, "\n"))
		if err != nil {
			return v, err
		}
		defer f.Close()
		hash := sha256.New()
		if _, err := io.Copy(hash, f); err != nil {
			return v, err
		}
		v.Conflicted = true
		v.IndexTree = fmt.Sprintf("unmerged:%x", hash.Sum(nil))
		return v, nil
	}
	v.IndexTree = strings.TrimSpace(tree)
	return v, nil
}

func verifyGitAction(action GitAction, v checkoutVersion, withIndex bool) error {
	if action.ExpectedHead == nil || *action.ExpectedHead != v.Head ||
		action.ExpectedBranch == nil || *action.ExpectedBranch != v.Branch ||
		(withIndex && (action.ExpectedIndex == nil || *action.ExpectedIndex != v.IndexTree)) {
		return errors.New("The branch, HEAD or staged changes have changed. Refresh and review them again")
	}
	return nil
}

func remoteNames(repo string) ([]string, error) {
	return remoteNamesWithContext(context.Background(), repo)
}

func remoteNamesWithContext(ctx context.Context, repo string) ([]string, error) {
	out, err := gitWithContext(ctx, 15*time.Second, repo, "remote")
	if err != nil {
		return nil, err
	}
	if out == "" {
		return []string{}, nil
	}
	return strings.Split(strings.TrimSuffix(out, "\n"), "\n"), nil
}

func displayRemote(raw string) string {
	u, err := url.Parse(raw)
	if err == nil && u.Scheme != "" && u.Opaque == "" {
		u.User = nil
		u.RawQuery, u.Fragment = "", ""
		u.ForceQuery = false
		return u.String()
	}
	return raw
}

func gitPublishStateFromInputs(v reviewInputs) (publishState, error) {
	return gitPublishStateContext(context.Background(), v)
}
func gitPublishStateContext(ctx context.Context, v reviewInputs) (publishState, error) {
	s := publishState{Repo: v.root, HiddenFiles: len(v.hidden), ConflictFiles: v.conflicts, RemoteURLs: map[string][]string{}}
	s.Branch, s.Head = v.branch, v.head
	s.FetchURLs = map[string]string{}
	s.UpstreamRemote, s.UpstreamBranch, s.PreferredRemote = branchConfig(v.config, v.branch)
	var group errgroup.Group
	group.Go(func() error {
		tree, err := stagedTreeFromIndexWithContext(ctx, v.root, filepath.Join(v.gitDir, "index"))
		if err != nil {
			current, err := readCheckoutWithContext(ctx, v.root, true)
			if err != nil {
				return err
			}
			s.IndexTree, s.Conflicted = current.IndexTree, current.Conflicted
		} else {
			s.IndexTree = strings.TrimSpace(tree)
		}
		return nil
	})
	group.Go(func() error {
		files, err := comparisonFilesContext(ctx, v.root, []string{"--cached"}, nil, nil)
		s.Staged = files
		return err
	})
	group.Go(func() error {
		untracked := v.untracked
		if v.deferCounts {
			untracked = nil
		}
		files, err := comparisonFilesContext(ctx, v.root, nil, untracked, v.counts)
		if v.deferCounts {
			seen := make(map[string]bool, len(files))
			for _, f := range files {
				seen[f.Path] = true
			}
			for _, path := range v.untracked {
				if !seen[path] {
					files = append(files, File{Path: path, Status: "?"})
				}
			}
			s.DeferredCounts = true
		}
		s.Unstaged = files
		return err
	})
	group.Go(func() error {
		if ident, err := gitWithContext(ctx, 15*time.Second, v.root, "var", "GIT_AUTHOR_IDENT"); err == nil {
			if end := strings.LastIndex(ident, "> "); end >= 0 {
				s.Author = ident[:end+1]
			}
		}
		return nil
	})
	if s.UpstreamRemote != "" && s.Head != "" {
		group.Go(func() error {
			if counts, err := gitWithContext(ctx, 15*time.Second, v.root, "rev-list", "--left-right", "--count", "HEAD...@{upstream}", "--"); err == nil {
				var ahead, behind int
				if _, err := fmt.Sscan(counts, &ahead, &behind); err != nil {
					return err
				}
				s.Ahead, s.Behind = &ahead, &behind
				if ahead > 0 && behind > 0 {
					s.RewriteLease = rewrittenUpstream(v.root)
				}
			}
			return nil
		})
	}
	group.Go(func() error {
		remotes, err := remoteNamesWithContext(ctx, v.root)
		if err != nil {
			return err
		}
		s.Remotes = remotes
		for _, name := range remotes {
			s.FetchURLs[name], _ = remoteFetchURL(ctx, v.root, name)
			if v.branch != "" && v.head != "" && s.UpstreamBranch == "" &&
				(s.UpstreamRemote == "" || s.UpstreamRemote == name) && v.remoteRefs[name+"/"+v.branch] {
				s.TrackingRemotes = append(s.TrackingRemotes, name)
			}
			out, err := remoteURLs(ctx, v.root, name, "--push", "--all")
			if err == nil {
				s.RemoteURLs[name] = displayRemoteURLs(out)
			} else {
				s.RemoteURLs[name] = []string{}
			}
		}
		return nil
	})
	if err := group.Wait(); err != nil {
		return s, err
	}
	if s.PreferredRemote == "" {
		switch {
		case slices.Contains(s.Remotes, "origin"):
			s.PreferredRemote = "origin"
		case len(s.Remotes) == 1:
			s.PreferredRemote = s.Remotes[0]
		}
	}
	s.UpstreamGone = s.UpstreamRemote != "" && s.UpstreamRemote != "." && s.UpstreamBranch != "" && s.Head != "" &&
		s.Ahead == nil && !v.remoteRefs[s.UpstreamRemote+"/"+s.UpstreamBranch]
	return s, nil
}

func (a *API) beginGitWrite(repo string) (func(), error) {
	writes := &a.gitWrites
	if h := a.Harness; h != nil {
		writes = &h.gitWrites
		h.mu.Lock()
		defer h.mu.Unlock()
		if h.closed {
			return nil, errors.New("The workspace is closing")
		}
		for _, ws := range h.occupiedCheckouts() {
			if ws == repo {
				return nil, errors.New("Wait for the agent to finish in this checkout, or stop its run")
			}
		}
	}
	if _, busy := writes.LoadOrStore(repo, true); busy {
		return nil, errors.New("A Git operation is already in progress in this checkout")
	}
	return func() { writes.Delete(repo) }, nil
}

var remoteCredentialPattern = regexp.MustCompile(`https?://[^\s/@]+@`)

func sanitizeRemoteText(text string) string {
	return remoteCredentialPattern.ReplaceAllStringFunc(text, func(match string) string {
		if scheme, _, ok := strings.Cut(match, "://"); ok {
			return scheme + "://"
		}
		return match
	})
}

func friendlyRemoteError(err error) error {
	if err == nil {
		return nil
	}
	msg := sanitizeRemoteText(err.Error())
	if existing := errorCode(err); existing != "" {
		if msg == err.Error() {
			return err
		}
		return withErrorCode(existing, errors.New(msg))
	}
	lower := strings.ToLower(msg)
	if strings.Contains(lower, "could not read username") || strings.Contains(lower, "terminal prompts disabled") {
		host := "this remote"
		if idx := strings.Index(msg, "'http"); idx >= 0 {
			rest := msg[idx+1:]
			if end := strings.IndexByte(rest, '\''); end > 0 {
				host = rest[:end]
			}
		}
		return withErrorCode("git_push_auth", fmt.Errorf("Authentication required for %s. Run git fetch in Terminal once to save credentials in your keychain, or switch the remote to SSH.", host))
	}
	if strings.Contains(lower, "authentication failed") ||
		strings.Contains(lower, "invalid username or token") ||
		strings.Contains(lower, "invalid username or password") ||
		strings.Contains(lower, "returned error: 401") {
		return withErrorCode("git_push_auth", fmt.Errorf("Authentication failed for remote. Check your credentials or token permissions.\n%s", msg))
	}
	if strings.Contains(lower, "returned error: 403") || strings.Contains(lower, "write access to repository not granted") {
		return withErrorCode("git_remote_permission_denied", fmt.Errorf("The remote server denied this request due to insufficient permissions.\n%s", msg))
	}
	if strings.Contains(lower, "returned error: 404") || strings.Contains(lower, "repository not found") {
		return withErrorCode("git_remote_not_found", fmt.Errorf("Repository not found. Check the remote URL and your access.\n%s", msg))
	}
	if strings.Contains(lower, "returned error: 429") {
		return withErrorCode("git_remote_rate_limited", fmt.Errorf("The remote server is rate limiting requests. Try again later.\n%s", msg))
	}
	if strings.Contains(lower, "ssl certificate problem") || strings.Contains(lower, "server certificate verification failed") {
		return withErrorCode("git_remote_certificate", fmt.Errorf("Git could not verify the remote server certificate.\n%s", msg))
	}
	if strings.Contains(lower, "permission denied (publickey)") ||
		strings.Contains(lower, "host key verification failed") ||
		(strings.Contains(lower, "could not read from remote repository") &&
			(strings.Contains(lower, "ssh") || strings.Contains(lower, "publickey") || strings.Contains(lower, "git@"))) {
		return withErrorCode("git_push_auth", fmt.Errorf("SSH authentication failed. Verify your SSH key, ssh-agent, or known_hosts configuration.\n%s", msg))
	}
	if strings.Contains(lower, "[remote rejected]") ||
		strings.Contains(lower, "pre-receive hook declined") ||
		strings.Contains(lower, "protected branch") ||
		strings.Contains(lower, "denied to ") {
		return withErrorCode("git_push_remote_rejected", fmt.Errorf("Remote rejected the push.\n%s", msg))
	}
	if strings.Contains(lower, "non-fast-forward") ||
		strings.Contains(lower, "fetch first") ||
		strings.Contains(lower, "stale info") ||
		strings.Contains(lower, "[rejected]") {
		return withErrorCode("git_push_rejected", fmt.Errorf("Push rejected because the remote branch has newer commits. Pull or sync before pushing.\n%s", msg))
	}
	if strings.Contains(lower, "conflict (") ||
		strings.Contains(lower, "automatic merge failed") ||
		strings.Contains(lower, "could not apply ") ||
		strings.Contains(lower, "need to resolve your current index first") ||
		strings.Contains(lower, "resolve all conflicts") {
		return withErrorCode("git_conflict", fmt.Errorf("Operation stopped due to conflicts. Resolve the conflicted files and continue.\n%s", msg))
	}
	if strings.Contains(lower, "could not resolve host") ||
		strings.Contains(lower, "failed to connect") ||
		strings.Contains(lower, "connection refused") ||
		strings.Contains(lower, "unable to access") ||
		strings.Contains(lower, "does not appear to be a git repository") ||
		strings.Contains(lower, "git timed out") ||
		strings.Contains(lower, "connection timed out") ||
		strings.Contains(lower, "network is unreachable") {
		return withErrorCode("git_remote_unreachable", fmt.Errorf("Could not reach the remote repository.\n%s", msg))
	}
	if msg != err.Error() {
		return errors.New(msg)
	}
	return err
}

func gitFolderError(path string, err error) error {
	if err == nil || path == "" {
		return err
	}
	if directoryUnavailable(path) {
		return errors.New("Workspace directory is unavailable")
	}
	if strings.Contains(err.Error(), "not a git repository") {
		return errors.New("This folder is no longer a Git repository")
	}
	return err
}

func (a *API) handleGit(ctx context.Context, operation string, req Request) (any, error) {
	result, err := a.runGitOperation(ctx, operation, req)
	return result, gitFolderError(req.Repo, err)
}

func (a *API) runGitOperation(ctx context.Context, operation string, req Request) (any, error) {
	if operation == "state" {
		route := "git/state"
		if req.Action == "summary" {
			route = "git/summary"
		}
		data, err := a.readReviewContext(ctx, route, Query{Repo: req.Repo})
		return data, interruptedReadError(err)
	}
	ctx = withInteractiveGit(ctx)
	repo, err := RootWithContext(ctx, req.Repo)
	if err != nil {
		return nil, err
	}
	selected, err := filepath.EvalSymlinks(req.Repo)
	if err != nil {
		return nil, err
	}
	selected, err = filepath.Abs(selected)
	if err != nil || !sameDirectory(selected, repo) {
		return nil, errors.New("The selected checkout has moved. Reopen its Git repository")
	}
	req.Repo = repo
	if operation == "discard" || operation == "discard/undo" || operation == "index/undo" {
		done, err := a.beginGitWrite(repo)
		if err != nil {
			return nil, err
		}
		defer done()
		if operation == "index/undo" {
			return nil, a.undoIndex(repo, req.UndoToken)
		}
		if operation == "discard/undo" {
			if err := UndoDiscard(repo, req.UndoToken); err != nil {
				return nil, err
			}
			return map[string]bool{"undone": true}, nil
		}
		token, err := Discard(repo, req.Mode, req.Path, req.HunkIndex, req.Hash)
		if err != nil {
			return nil, err
		}
		return map[string]string{"undoToken": token}, nil
	}

	if operation != "preview" && operation != "edit-preview" {
		done, err := a.beginGitWrite(repo)
		if err != nil {
			return nil, err
		}
		defer done()
	}
	if operation == "fetch" {
		args := []string{"fetch", "--prune"}
		if remote := strings.TrimSpace(req.Remote); remote != "" {
			args = append(args, "--", remote)
		} else {
			args = append(args, "--all")
		}
		_, err := gitCommand(ctx, 2*time.Minute, repo, nil, networkGitExtraEnv(ctx, repo), args...)
		if err != nil {
			return nil, friendlyRemoteError(err)
		}
		return map[string]string{"message": "Fetched from remote"}, nil
	}
	withIndex := operation != "push" && operation != "track"
	version, err := readCheckoutWithContext(ctx, repo, withIndex)
	if err != nil {
		return nil, err
	}
	if operation == "edit-preview" {
		return openLineEdit(req, version)
	}
	if err := verifyGitAction(req.GitAction, version, withIndex); err != nil {
		return nil, err
	}
	var message string
	switch operation {
	case "edit":
		return saveLineEdit(req, version)
	case "preview":
		preview, err := IndexPreview(req.Query)
		if err != nil {
			return nil, err
		}
		current, err := readCheckoutWithContext(ctx, repo, true)
		if err != nil {
			return nil, err
		}
		return preview, verifyGitAction(req.GitAction, current, true)
	case "index":
		if req.Undoable {
			return a.updateIndexWithUndo(req, version)
		}
		err = ChangeIndex(req.Query, req.Hash, req.HunkIndex)
		message = "Index updated"
	case "commit":
		message, err = commitStaged(ctx, repo, version, req.GitAction)
		if err == nil {
			head, _ := optionalGitWithContext(ctx, repo, "rev-parse", "--quiet", "--verify", "HEAD^{commit}")
			if head != "" {
				return map[string]string{"message": message, "head": head}, nil
			}
		}
	case "remote":
		err = addGitRemote(repo, req.Remote, req.RemoteURL)
		message = "Remote added"
	case "track":
		return trackRemoteBranch(ctx, repo, version, req.GitAction)
	case "push":
		message, err = pushBranch(ctx, repo, version, req.Remote, req.Destination, req.ExpectedRemoteURLs)
		err = friendlyRemoteError(err)
	default:
		return nil, errors.New("Unknown Git operation")
	}
	return map[string]string{"message": message}, err
}

func addGitRemote(repo, name, target string) error {
	if name == "" || strings.HasPrefix(name, "-") || strings.ContainsAny(name, "\r\n\t") {
		return errors.New("Enter a valid remote name")
	}
	if _, err := git(repo, "check-ref-format", "refs/remotes/"+name+"/HEAD"); err != nil {
		return errors.New("Enter a valid remote name")
	}
	if target == "" || strings.HasPrefix(target, "-") || strings.ContainsAny(target, "\r\n\x00") {
		return errors.New("Enter a Git URL or an absolute path to a remote repository")
	}
	if !filepath.IsAbs(target) {
		if strings.Contains(target, "://") {
			u, err := url.Parse(target)
			if err != nil || !slices.Contains([]string{"https", "http", "ssh", "git", "file"}, u.Scheme) || (u.Host == "" && u.Scheme != "file") {
				return errors.New("Enter a Git URL using HTTPS, SSH, Git or file transport")
			}
		} else {
			host, path, ok := strings.Cut(target, ":")
			if !ok || host == "" || path == "" || strings.HasPrefix(path, ":") || strings.ContainsAny(host, "/ \t") {
				return errors.New("Enter an SSH remote such as git@host:team/project.git, or an absolute local path")
			}
		}
	}
	_, err := git(repo, "remote", "add", "--", name, target)
	return err
}

type reviewedIndex struct {
	path string
	lock string
}

func (idx *reviewedIndex) env() []string {
	return []string{"GIT_INDEX_FILE=" + idx.lock}
}

func (idx *reviewedIndex) close() {
	if idx.lock != "" {
		os.Remove(idx.lock)
	}
}

func (idx *reviewedIndex) install() error {
	lock := idx.lock
	idx.lock = ""
	if err := os.Rename(lock, idx.path); err != nil {
		return fmt.Errorf("Git could not install the prepared index from %s: %w", lock, err)
	}
	return nil
}

func lockReviewedIndex(ctx context.Context, repo string, expected checkoutVersion) (*reviewedIndex, error) {
	if expected.Conflicted {
		return nil, errors.New("Resolve the conflicting files before staging individual lines")
	}
	name, err := gitWithContext(ctx, 15*time.Second, repo, "rev-parse", "--path-format=absolute", "--git-path", "index")
	if err != nil {
		return nil, err
	}
	path := strings.TrimSuffix(name, "\n")
	idx := &reviewedIndex{path: path, lock: path + ".lock"}
	file, err := os.OpenFile(idx.lock, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0666)
	if err != nil {
		if errors.Is(err, os.ErrExist) {
			return nil, withErrorCode("git_index_locked", fmt.Errorf("Another Git process appears to be running (%s exists). Wait for it to finish, or remove the stale lock file if no Git process is running.", idx.lock))
		}
		return nil, fmt.Errorf("Lock the Git index: %w", err)
	}
	ready := false
	defer func() {
		if !ready {
			idx.close()
		}
	}()
	source, err := os.Open(path)
	empty := os.IsNotExist(err)
	if err == nil {
		info, statErr := source.Stat()
		err = statErr
		if err == nil {
			err = file.Chmod(info.Mode().Perm())
		}
		if err == nil {
			_, err = io.Copy(file, source)
		}
		source.Close()
	}
	closeErr := file.Close()
	if err != nil && !empty {
		return nil, err
	}
	if closeErr != nil {
		return nil, closeErr
	}
	if empty {
		if _, err := gitCommand(ctx, 15*time.Second, repo, nil, idx.env(), "read-tree", "--empty"); err != nil {
			return nil, err
		}
	}
	tree, err := gitCommand(ctx, 15*time.Second, repo, nil, idx.env(), "write-tree")
	if err != nil {
		return nil, err
	}
	current, err := readCheckoutWithContext(ctx, repo, false)
	if err != nil {
		return nil, err
	}
	current.IndexTree = strings.TrimSpace(tree)
	if current != expected {
		return nil, errors.New("Staged content or branch changed. Refresh before continuing")
	}
	ready = true
	return idx, nil
}

func classifyCommitError(err error) error {
	if err == nil {
		return nil
	}
	if code := errorCode(err); code != "" {
		return err
	}
	lower := strings.ToLower(err.Error())
	switch {
	case strings.Contains(lower, "nothing to commit"),
		strings.Contains(lower, "nothing added to commit"),
		strings.Contains(lower, "no changes added to commit"):
		return withErrorCode("git_nothing_to_commit", err)
	case strings.Contains(lower, "gpg failed"),
		strings.Contains(lower, "failed to sign"),
		strings.Contains(lower, "secret key not available"):
		return withErrorCode("git_signing_failed", err)
	case strings.Contains(lower, "fatal:"), strings.Contains(lower, "permission denied"), strings.Contains(lower, "no space left on device"):
		return withErrorCode("git_commit_failed", err)
	default:
		return withErrorCode("git_hook_failed", err)
	}
}

func commitStaged(ctx context.Context, repo string, expected checkoutVersion, action GitAction) (string, error) {
	message := action.Message
	if err := rejectDuringAm(repo, "committing"); err != nil {
		return "", err
	}
	if expected.Conflicted {
		return "", withErrorCode("git_conflict", errors.New("Resolve and stage the conflicting files before committing"))
	}
	if action.Amend {
		if expected.Head == "" {
			return "", errors.New("Cannot amend without an existing commit")
		}
		if len(message) > 64*1024 || strings.ContainsRune(message, 0) {
			return "", errors.New("Enter a commit message of up to 64 KB")
		}
	} else if strings.TrimSpace(message) == "" || len(message) > 64*1024 || strings.ContainsRune(message, 0) {
		return "", errors.New("Enter a commit message of up to 64 KB")
	}
	var stdin io.Reader
	args := []string{"commit"}
	if action.Amend {
		args = append(args, "--amend")
		if strings.TrimSpace(message) == "" {
			args = append(args, "--no-edit")
		} else {
			args = append(args, "-F", "-")
			stdin = strings.NewReader(message)
		}
	} else {
		args = append(args, "-F", "-")
		stdin = strings.NewReader(message)
	}
	if _, err := gitWithContext(ctx, 15*time.Second, repo, "var", "GIT_AUTHOR_IDENT"); err != nil {
		identity, err := validatedCommitIdentity(ctx, repo, action.AuthorName, action.AuthorEmail)
		if err != nil {
			return "", withErrorCode("git_identity_required", err)
		}
		args = append([]string{"-c", "user.name=" + identity[0], "-c", "user.email=" + identity[1]}, args...)
	}
	idx, err := lockReviewedIndex(ctx, repo, expected)
	if err != nil {
		return "", err
	}
	defer idx.close()
	_, commitErr := gitCommand(ctx, 5*time.Minute, repo, stdin, idx.env(), args...)
	if err := idx.install(); err != nil {
		return "", fmt.Errorf("Check git log before retrying. %w", err)
	}
	if commitErr != nil {
		return "", classifyCommitError(commitErr)
	}
	head, err := gitWithContext(ctx, 15*time.Second, repo, "rev-parse", "--short", "HEAD")
	if err != nil {
		return "Commit created", nil
	}
	result := "Created commit " + strings.TrimSpace(head)
	if tree, err := gitWithContext(ctx, 15*time.Second, repo, "rev-parse", "HEAD^{tree}"); err == nil && strings.TrimSpace(tree) != expected.IndexTree {
		result += ". Git hooks changed the staged content. Review the commit before pushing"
	}
	return result, nil
}

func validatedCommitIdentity(ctx context.Context, repo, name, email string) ([2]string, error) {
	var identity [2]string
	name = strings.TrimSpace(name)
	email = strings.TrimSpace(email)
	if name == "" || strings.ContainsAny(name, "\r\n\x00") || email == "" || strings.ContainsAny(email, "\r\n\x00") {
		return identity, errors.New("Enter a name and email for this commit")
	}
	if strings.ContainsAny(email, " <>\t") || strings.Count(email, "@") != 1 || strings.HasPrefix(email, "@") || strings.HasSuffix(email, "@") {
		return identity, errors.New("Enter a valid email for this commit")
	}
	_, err := gitWithContext(ctx, 10*time.Second, repo, "-c", "user.name="+name, "-c", "user.email="+email, "var", "GIT_AUTHOR_IDENT")
	if err != nil {
		return identity, errors.New("Git could not use the supplied commit identity")
	}
	identity = [2]string{name, email}
	return identity, nil
}

func pushBranch(ctx context.Context, repo string, version checkoutVersion, remote, destination string, expectedURLs []string, lease ...string) (string, error) {
	ctx = withInteractiveGit(ctx)
	if version.Head == "" || version.Branch == "" {
		return "", errors.New("Check out a branch with a commit before pushing")
	}
	if destination == "" {
		return "", errors.New("Enter a valid destination branch name")
	}
	destRef := "refs/heads/" + destination
	var (
		names        []string
		namesErr     error
		refFormatErr error
		targets      string
		targetsErr   error
		sshEnv       []string
	)
	var pre errgroup.Group
	pre.Go(func() error {
		names, namesErr = remoteNamesWithContext(ctx, repo)
		return nil
	})
	pre.Go(func() error {
		_, refFormatErr = gitWithContext(ctx, 15*time.Second, repo, "check-ref-format", destRef)
		return nil
	})
	pre.Go(func() error {
		targets, targetsErr = remoteURLs(ctx, repo, remote, "--push", "--all")
		return nil
	})
	pre.Go(func() error {
		sshEnv = networkGitExtraEnv(ctx, repo)
		return nil
	})
	_ = pre.Wait()
	if namesErr != nil {
		return "", namesErr
	}
	if !slices.Contains(names, remote) {
		return "", withErrorCode("git_no_remote", errors.New("Choose a configured Git remote"))
	}
	if refFormatErr != nil {
		return "", errors.New("Enter a valid destination branch name")
	}
	if targetsErr != nil {
		return "", targetsErr
	}
	rawURLs := strings.Split(strings.TrimSuffix(targets, "\n"), "\n")
	if !slices.Equal(displayRemoteURLs(targets), expectedURLs) {
		return "", errors.New("The remote destination has changed. Refresh before pushing")
	}
	args := []string{"-c", "remote." + remote + ".mirror=false", "push", "--no-follow-tags", "--recurse-submodules=no"}
	if len(lease) > 0 {
		args = append(args, "--force-with-lease="+destRef+":"+lease[0])
	}
	args = append(args, "--", remote, version.Head+":"+destRef)
	_, err := gitCommand(ctx, 5*time.Minute, repo, nil, sshEnv, args...)
	if err != nil {
		detail := err.Error()
		for _, raw := range rawURLs {
			if raw != "" {
				detail = strings.ReplaceAll(detail, raw, displayRemote(raw))
			}
		}
		return "", friendlyRemoteError(fmt.Errorf("Push to %s/%s: %s", remote, destination, detail))
	}
	message := "Pushed to " + remote + "/" + destination
	localHead, err := gitWithContext(ctx, 15*time.Second, repo, "rev-parse", "--verify", "refs/heads/"+version.Branch)
	if err != nil || strings.TrimSpace(localHead) != version.Head {
		return message + " (the local branch changed during push)", nil
	}
	config, err := gitWithContext(ctx, 15*time.Second, repo, "config", "--null", "--list")
	upstream, merge, _ := branchConfig(config, version.Branch)
	if err == nil && merge == "" && (upstream == "" || upstream == remote) {
		if _, err := gitWithContext(ctx, 15*time.Second, repo, "branch", "--set-upstream-to=refs/remotes/"+remote+"/"+destination, "--", version.Branch); err != nil {
			message += " (upstream tracking was not set)"
		}
	}
	return message, nil
}
