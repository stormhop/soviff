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
	"slices"
	"strings"
	"time"

	"golang.org/x/sync/errgroup"
)

type checkoutVersion struct {
	Branch     string `json:"branch"`
	Head       string `json:"head"`
	IndexTree  string `json:"indexTree"`
	Conflicted bool   `json:"conflicted"`
}

type publishState struct {
	ConflictFiles map[string]conflictFile `json:"conflictFiles,omitempty"`
	RewriteLease  string                  `json:"rewriteLease,omitempty"`
	checkoutVersion
	Repo            string              `json:"repo"`
	Author          string              `json:"author"`
	Staged          []File              `json:"staged"`
	Unstaged        []File              `json:"unstaged"`
	Remotes         []string            `json:"remotes"`
	RemoteURLs      map[string][]string `json:"remoteURLs"`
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
	dir, err := os.MkdirTemp("", "hunklo-staged-tree-")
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
	s := publishState{Repo: v.root, ConflictFiles: v.conflicts, RemoteURLs: map[string][]string{}}
	s.Branch, s.Head = v.branch, v.head
	config := map[string]string{}
	for entry := range strings.SplitSeq(v.config, "\x00") {
		key, value, _ := strings.Cut(entry, "\n")
		config[key] = value
	}
	s.UpstreamRemote = config["branch."+v.branch+".remote"]
	s.UpstreamBranch = strings.TrimPrefix(config["branch."+v.branch+".merge"], "refs/heads/")
	s.PreferredRemote = config["branch."+v.branch+".pushremote"]
	if s.PreferredRemote == "" {
		s.PreferredRemote = config["remote.pushdefault"]
	}
	if s.PreferredRemote == "" {
		s.PreferredRemote = s.UpstreamRemote
	}
	var group errgroup.Group
	group.Go(func() error {
		tree, err := stagedTreeFromIndex(v.root, filepath.Join(v.gitDir, "index"))
		if err != nil {
			current, err := readCheckout(v.root, true)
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
		files, err := readComparisonFiles(v.root, []string{"--cached"}, nil)
		s.Staged = files
		return err
	})
	group.Go(func() error {
		files, err := readComparisonFiles(v.root, nil, v.untracked)
		s.Unstaged = files
		return err
	})
	group.Go(func() error {
		if ident, err := git(v.root, "var", "GIT_AUTHOR_IDENT"); err == nil {
			if end := strings.LastIndex(ident, "> "); end >= 0 {
				s.Author = ident[:end+1]
			}
		}
		return nil
	})
	if s.UpstreamRemote != "" && s.Head != "" {
		group.Go(func() error {
			if counts, err := git(v.root, "rev-list", "--left-right", "--count", "HEAD...@{upstream}", "--"); err == nil {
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
		remotes, err := remoteNames(v.root)
		if err != nil {
			return err
		}
		s.Remotes = remotes
		for _, name := range remotes {
			out, err := git(v.root, "remote", "get-url", "--push", "--all", "--", name)
			if err != nil {
				return err
			}
			for raw := range strings.SplitSeq(strings.TrimSuffix(out, "\n"), "\n") {
				s.RemoteURLs[name] = append(s.RemoteURLs[name], displayRemote(raw))
			}
		}
		return nil
	})
	if err := group.Wait(); err != nil {
		return s, err
	}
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
		for _, ws := range h.activeWorkspaces {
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

func friendlyRemoteError(err error) error {
	if err == nil {
		return nil
	}
	msg := err.Error()
	lower := strings.ToLower(msg)
	if strings.Contains(lower, "could not read username") || strings.Contains(lower, "terminal prompts disabled") {
		host := "this remote"
		if idx := strings.Index(msg, "'http"); idx >= 0 {
			rest := msg[idx+1:]
			if end := strings.IndexByte(rest, '\''); end > 0 {
				host = rest[:end]
			}
		}
		return fmt.Errorf("Authentication required for %s. Run git fetch in Terminal once to save credentials in your keychain, or switch the remote to SSH.", host)
	}
	return err
}

func (a *API) handleGit(ctx context.Context, operation string, req Request) (any, error) {
	if operation == "state" {
		return a.readReview("git/state", Query{Repo: req.Repo})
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
	if err != nil || selected != repo {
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
		_, err := gitCommand(ctx, 2*time.Minute, repo, nil, networkGitExtraEnv(ctx, repo), "fetch", "--prune")
		if err != nil {
			return nil, friendlyRemoteError(err)
		}
		return map[string]string{"message": "Fetched from remote"}, nil
	}
	withIndex := operation != "push"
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

func commitStaged(ctx context.Context, repo string, expected checkoutVersion, action GitAction) (string, error) {
	message := action.Message
	if expected.Conflicted {
		return "", errors.New("Resolve and stage the conflicting files before committing")
	}
	if strings.TrimSpace(message) == "" || len(message) > 64*1024 || strings.ContainsRune(message, 0) {
		return "", errors.New("Enter a commit message of up to 64 KB")
	}
	args := []string{"commit", "-F", "-"}
	if action.Amend {
		if expected.Head == "" {
			return "", errors.New("Cannot amend without an existing commit")
		}
		args = append(args, "--amend")
	}
	if _, err := gitWithContext(ctx, 15*time.Second, repo, "var", "GIT_AUTHOR_IDENT"); err != nil {
		identity, err := validatedCommitIdentity(ctx, repo, action.AuthorName, action.AuthorEmail)
		if err != nil {
			return "", err
		}
		args = append([]string{"-c", "user.name=" + identity[0], "-c", "user.email=" + identity[1]}, args...)
	}
	idx, err := lockReviewedIndex(ctx, repo, expected)
	if err != nil {
		return "", err
	}
	defer idx.close()
	_, commitErr := gitCommand(ctx, 5*time.Minute, repo, strings.NewReader(message), idx.env(), args...)
	if err := idx.install(); err != nil {
		return "", fmt.Errorf("Check git log before retrying. %w", err)
	}
	if commitErr != nil {
		return "", commitErr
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
		targets, targetsErr = gitWithContext(ctx, 15*time.Second, repo, "remote", "get-url", "--push", "--all", "--", remote)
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
		return "", errors.New("Choose a configured Git remote")
	}
	if refFormatErr != nil {
		return "", errors.New("Enter a valid destination branch name")
	}
	if targetsErr != nil {
		return "", targetsErr
	}
	rawURLs := strings.Split(strings.TrimSuffix(targets, "\n"), "\n")
	displayURLs := make([]string, 0, len(rawURLs))
	for _, raw := range rawURLs {
		displayURLs = append(displayURLs, displayRemote(raw))
	}
	if !slices.Equal(displayURLs, expectedURLs) {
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
		return "", fmt.Errorf("Push to %s/%s: %s", remote, destination, detail)
	}
	message := "Pushed to " + remote + "/" + destination
	localHead, err := gitWithContext(ctx, 15*time.Second, repo, "rev-parse", "--verify", "refs/heads/"+version.Branch)
	if err != nil || strings.TrimSpace(localHead) != version.Head {
		return message + " (the local branch changed during push)", nil
	}
	upstream, err := optionalGitWithContext(ctx, repo, "config", "--get", "branch."+version.Branch+".remote")
	if err == nil && upstream == "" {
		if _, err := gitWithContext(ctx, 15*time.Second, repo, "branch", "--set-upstream-to=refs/remotes/"+remote+"/"+destination, "--", version.Branch); err != nil {
			message += " (upstream tracking was not set)"
		}
	}
	return message, nil
}
