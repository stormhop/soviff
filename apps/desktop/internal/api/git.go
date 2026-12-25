package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

var errDiffTooLarge = errors.New("Diff exceeds 4 MB. Select a smaller comparison.")
var errGitListTooLarge = errors.New("Git returned more than 64 MB of file names. Add generated folders to .gitignore")
var errUntrackedTooLarge = errors.New("File exceeds the 2 MB preview limit")

type limitedBuffer struct {
	limit    int
	overflow error
	data     bytes.Buffer
	err      error
}

type gitExecError struct {
	output string
	err    error
}

func (e gitExecError) Error() string {
	if e.output != "" {
		return e.output
	}
	return e.err.Error()
}

func (e gitExecError) Unwrap() error {
	return e.err
}

func combineGitOutput(stderr, stdout string) string {
	const maxLen = 16 * 1024
	const suffix = "\n… (output truncated)"
	errPart := strings.TrimSpace(stderr)
	outPart := strings.TrimSpace(stdout)
	var combined string
	switch {
	case errPart != "" && outPart != "":
		combined = errPart + "\n" + outPart
	case errPart != "":
		combined = errPart
	default:
		combined = outPart
	}
	if len(combined) > maxLen {
		cut := maxLen - len(suffix)
		for cut > 0 && !utf8.RuneStart(combined[cut]) {
			cut--
		}
		combined = combined[:cut] + suffix
	}
	return combined
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if b.data.Len()+len(p) > b.limit {
		b.err = b.overflow
		if b.err == nil {
			b.err = errDiffTooLarge
		}
		return 0, b.err
	}
	return b.data.Write(p)
}

func repositoryEnvironment() []string {
	env := os.Environ()
	kept := env[:0]
	for _, entry := range env {
		key, _, _ := strings.Cut(entry, "=")
		switch key {
		case "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE",
			"GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_SHALLOW_FILE",
			"GIT_GRAFT_FILE", "GIT_NAMESPACE", "GIT_PREFIX", "GIT_INTERNAL_SUPER_PREFIX",
			"GIT_IMPLICIT_WORK_TREE", "GIT_QUARANTINE_PATH":
			continue
		}
		kept = append(kept, entry)
	}
	return kept
}

const gitWriteTimeout = 5 * time.Minute

func git(repo string, args ...string) (string, error) {
	return gitWithTimeout(15*time.Second, repo, args...)
}

func gitWithTimeout(timeout time.Duration, repo string, args ...string) (string, error) {
	return gitWithContext(context.Background(), timeout, repo, args...)
}

func gitWithContext(parent context.Context, timeout time.Duration, repo string, args ...string) (string, error) {
	return gitCommand(parent, timeout, repo, nil, nil, args...)
}

type interactiveGitKey struct{}

func withInteractiveGit(ctx context.Context) context.Context {
	return context.WithValue(ctx, interactiveGitKey{}, true)
}

func isInteractiveGit(ctx context.Context) bool {
	if ctx == nil {
		return false
	}
	v, _ := ctx.Value(interactiveGitKey{}).(bool)
	return v
}

func gitEnvironment() []string {
	env := repositoryEnvironment()
	home, _ := os.UserHomeDir()
	extra := []string{"/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"}
	if runtime.GOOS == "windows" {
		extra = nil
	}
	if home != "" {
		extra = append([]string{filepath.Join(home, ".local/bin")}, extra...)
	}
	foundPath := false
	hasGitAskpass := false
	hasSSHAskpass := false
	for i, entry := range env {
		key, value, _ := strings.Cut(entry, "=")
		if runtime.GOOS == "windows" {
			key = strings.ToUpper(key)
		}
		switch key {
		case "PATH":
			dirs := filepath.SplitList(value)
			seen := make(map[string]bool, len(dirs))
			for _, d := range dirs {
				seen[d] = true
			}
			for _, d := range extra {
				if !seen[d] {
					dirs = append(dirs, d)
					seen[d] = true
				}
			}
			env[i] = "PATH=" + strings.Join(dirs, string(os.PathListSeparator))
			foundPath = true
		case "GIT_ASKPASS":
			hasGitAskpass = true
		case "SSH_ASKPASS":
			hasSSHAskpass = true
		}
	}
	if !foundPath {
		env = append(env, "PATH="+strings.Join(extra, string(os.PathListSeparator)))
	}
	if !hasGitAskpass {
		env = append(env, "GIT_ASKPASS=")
	}
	if !hasSSHAskpass {
		env = append(env, "SSH_ASKPASS=")
	}
	return append(env, "GIT_TERMINAL_PROMPT=0", "GIT_OPTIONAL_LOCKS=0", "GCM_INTERACTIVE=never", "LC_ALL=C")
}

func networkGitExtraEnv(ctx context.Context, repo string) []string {
	if os.Getenv("GIT_SSH_COMMAND") != "" || os.Getenv("GIT_SSH") != "" {
		return nil
	}
	if cmd, err := gitWithContext(ctx, 5*time.Second, repo, "config", "--get", "core.sshCommand"); err == nil && strings.TrimSpace(cmd) != "" {
		return nil
	}
	return []string{"GIT_SSH_COMMAND=ssh -o BatchMode=yes"}
}

type repoGitSlots struct {
	active int
	slots  chan struct{}
}

var gitConcurrency = struct {
	sync.Mutex
	repos map[string]*repoGitSlots
}{repos: map[string]*repoGitSlots{}}

func acquireGitSlot(ctx context.Context, repo string) (func(), error) {
	gitConcurrency.Lock()
	entry := gitConcurrency.repos[repo]
	if entry == nil {
		entry = &repoGitSlots{slots: make(chan struct{}, 4)}
		gitConcurrency.repos[repo] = entry
	}
	entry.active++
	gitConcurrency.Unlock()
	release := func() {
		gitConcurrency.Lock()
		entry.active--
		if entry.active == 0 {
			delete(gitConcurrency.repos, repo)
		}
		gitConcurrency.Unlock()
	}
	select {
	case entry.slots <- struct{}{}:
		return func() { <-entry.slots; release() }, nil
	case <-ctx.Done():
		release()
		return nil, ctx.Err()
	}
}

func gitCommand(parent context.Context, timeout time.Duration, repo string, stdin io.Reader, extraEnv []string, args ...string) (string, error) {
	limit := 4 << 20
	if listsGitPaths(args) {
		limit = gitListLimit
	}
	return gitCommandLimit(parent, timeout, repo, stdin, extraEnv, limit, args...)
}

const gitListLimit = 64 << 20

func gitSubcommand(args []string) []string {
	for len(args) > 0 && strings.HasPrefix(args[0], "-") {
		if args[0] == "-c" && len(args) > 1 {
			args = args[1:]
		}
		args = args[1:]
	}
	return args
}

func locksGitIndex(args []string) bool {
	args = gitSubcommand(args)
	return len(args) > 0 && slices.Contains([]string{
		"add", "am", "apply", "checkout", "cherry-pick", "clean", "commit", "merge", "mv", "pull", "read-tree",
		"rebase", "reset", "restore", "revert", "rm", "stash", "submodule", "switch", "update-index",
	}, args[0])
}

func listsGitPaths(args []string) bool {
	args = gitSubcommand(args)
	if len(args) == 0 {
		return false
	}
	switch args[0] {
	case "status", "ls-files", "ls-tree", "for-each-ref", "worktree":
		return true
	case "diff":
		list := false
		for _, arg := range args[1:] {
			switch {
			case arg == "--":
				return list
			case arg == "-p" || arg == "--patch" || strings.HasPrefix(arg, "--unified"):
				return false
			case arg == "--raw" || arg == "--numstat" || arg == "--name-only" || arg == "--name-status":
				list = true
			}
		}
		return list
	}
	return false
}

func gitCommandLimit(parent context.Context, timeout time.Duration, repo string, stdin io.Reader, extraEnv []string, limit int, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	if !isInteractiveGit(parent) {
		release, e := acquireGitSlot(ctx, repo)
		if e != nil {
			return "", e
		}
		defer release()
	}
	cmd := exec.CommandContext(ctx, "git", append([]string{"--no-pager", "--literal-pathspecs", "-c", "core.quotepath=false", "-c", "core.fsmonitor=false", "-C", repo}, args...)...)
	cmd.Env = append(gitEnvironment(), extraEnv...)
	cmd.Stdin = stdin
	setProcessGroup(cmd)
	cmd.Cancel = func() error {
		return interruptProcessGroup(cmd.Process)
	}
	cmd.WaitDelay = 3 * time.Second
	out := limitedBuffer{limit: limit}
	if listsGitPaths(args) {
		out.overflow = errGitListTooLarge
	}
	var stderr bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &stderr
	started := time.Now()
	release, err := provider.StartCancellable(cmd)
	if err == nil {
		err = cmd.Wait()
		release()
	}
	if ctx.Err() != nil {
		_ = killProcessGroup(cmd.Process)
		if err != nil && locksGitIndex(args) {
			releaseInterruptedIndex(repo, started)
		}
	}
	if err != nil {
		if out.err != nil {
			return "", out.err
		}
		if ctx.Err() != nil {
			return "", errors.New("Git timed out")
		}
		return "", gitExecError{output: combineGitOutput(stderr.String(), out.data.String()), err: err}
	}
	return out.data.String(), nil
}
func Root(path string) (string, error) {
	return RootWithContext(context.Background(), path)
}
func RootWithContext(ctx context.Context, path string) (string, error) {
	if path == "" {
		return "", errors.New("Choose a Git repository")
	}
	p, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	s, err := gitWithContext(ctx, 15*time.Second, p, "rev-parse", "--show-toplevel")
	return filepath.FromSlash(strings.TrimSpace(s)), err
}
func comparison(q Query) ([]string, error) {
	switch q.Mode {
	case "working", "":
		if _, e := git(q.Repo, "rev-parse", "--verify", "HEAD"); e != nil {
			tree, err := git(q.Repo, "hash-object", "-t", "tree", "--stdin")
			if err != nil {
				return nil, err
			}
			return []string{strings.TrimSpace(tree)}, nil
		}
		return []string{"HEAD"}, nil
	case "staged":
		return []string{"--cached"}, nil
	case "unstaged":
		return nil, nil
	case "task":
		base, err := commitRef(q.Repo, q.Base)
		if err != nil || !strings.EqualFold(base, q.Base) {
			return nil, errors.New("Task comparison requires its original commit ID")
		}
		return []string{base}, nil
	case "branch":
		if q.Base == "" || strings.HasPrefix(q.Base, "-") {
			return nil, errors.New("Choose a base branch")
		}
		base, e := git(q.Repo, "rev-parse", "--verify", "--end-of-options", q.Base+"^{commit}")
		if e != nil {
			return nil, errors.New("Base must name a commit or branch")
		}
		merge, e := git(q.Repo, "merge-base", strings.TrimSpace(base), "HEAD")
		if e != nil {
			return nil, e
		}
		return []string{strings.TrimSpace(merge), "HEAD"}, nil
	case "turn", "commit":
		head, err := commitRef(q.Repo, q.Head)
		if err != nil {
			return nil, errors.New("Choose a valid comparison commit")
		}
		base := ""
		if q.Base == "" {
			base, err = git(q.Repo, "rev-parse", "--verify", "--end-of-options", head+"^1")
			if err != nil {
				commit, readErr := git(q.Repo, "cat-file", "commit", head)
				if readErr != nil {
					return nil, readErr
				}
				headers, _, _ := strings.Cut(commit, "\n\n")
				if strings.Contains(headers, "\nparent ") {
					return nil, errors.New("First parent is unavailable in this clone. Choose an available base revision")
				}
				base, err = git(q.Repo, "hash-object", "-t", "tree", "--stdin")
			}
		} else {
			base, err = commitRef(q.Repo, q.Base)
		}
		if err != nil {
			return nil, errors.New("Choose a valid base commit")
		}
		base = strings.TrimSpace(base)
		if q.Mode == "turn" {
			if record, err := readCheckpointRecord(q.Repo, head); err == nil && record.Turn != nil && record.Turn.Before == base {
				return []string{record.Turn.Base, record.Turn.Head}, nil
			}
		}
		return []string{base, head}, nil
	default:
		return nil, errors.New("Unknown comparison")
	}
}
func commitRef(repo, ref string) (string, error) {
	if ref == "" || strings.HasPrefix(ref, "-") {
		return "", errors.New("Invalid commit")
	}
	resolved, err := git(repo, "rev-parse", "--verify", "--end-of-options", ref+"^{commit}")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(resolved), nil
}

func Status(q Query) (Snapshot, error) {
	v, err := readReviewInputs(q.Repo, false)
	if err != nil {
		return Snapshot{}, err
	}
	q.Repo = v.root
	s, err := v.review("status", q)
	if err != nil {
		return Snapshot{}, err
	}
	return s.(Snapshot), nil
}

func snapshotForComparison(q Query, root, branch, head string, branches, args []string, files []File) Snapshot {
	s := Snapshot{Repo: root, Branch: branch, Head: head, Branches: branches, Files: files}
	if s.Branch == "" {
		s.Branch = "Detached HEAD"
	}
	if q.Mode == "branch" || q.Mode == "turn" || q.Mode == "commit" || q.Mode == "task" {
		s.Base = args[0]
	}
	if q.Mode == "branch" {
		s.Target = head
	} else if q.Mode == "turn" || q.Mode == "commit" {
		s.Target = args[1]
	}
	return s
}

func comparisonFiles(root string, args []string, mode string) ([]File, error) {
	return comparisonFilesWithContext(context.Background(), root, args, mode)
}

func comparisonFilesWithContext(ctx context.Context, root string, args []string, mode string) ([]File, error) {
	var untracked []string
	if mode == "" || mode == "working" || mode == "unstaged" || mode == "task" {
		out, err := gitWithContext(ctx, 15*time.Second, root, "ls-files", "--others", "--exclude-standard", "-z")
		if err != nil {
			return nil, err
		}
		commonDir := ""
		for _, path := range strings.Split(out, "\x00") {
			if strings.HasSuffix(path, "/") {
				if commonDir == "" {
					gitDir, err := resolveGitDir(root)
					if err != nil {
						return nil, err
					}
					commonDir = commonGitDir(gitDir)
				}
				if linkedWorktreeAt(commonDir, filepath.Join(root, path)) {
					continue
				}
			}
			untracked = append(untracked, path)
		}
	}
	_, hidden := limitUntracked(untracked, untrackedListLimit)
	counts := make(map[string]File, len(hidden))
	for _, path := range hidden {
		counts[path] = File{Path: path, Status: "?"}
	}
	return comparisonFilesContext(ctx, root, args, untracked, counts)
}

func comparisonFilesContext(ctx context.Context, root string, args, untracked []string, counts map[string]File) ([]File, error) {
	cmd := append([]string{"diff", "--no-ext-diff", "--no-textconv", "--find-renames", "--raw", "--numstat", "-z"}, args...)
	out, err := gitWithContext(ctx, 15*time.Second, root, append(cmd, "--")...)
	if err != nil {
		return nil, err
	}
	tokens := strings.Split(out, "\x00")
	files := []File{}
	indices := map[string]int{}
	for len(tokens) > 1 && strings.HasPrefix(tokens[0], ":") {
		fields := strings.Fields(tokens[0])
		if len(fields) != 5 {
			return nil, errors.New("Invalid Git diff record")
		}
		file := File{Status: fields[4][:1], Path: tokens[1], Submodule: fields[0] == ":160000" || fields[1] == "160000"}
		tokens = tokens[2:]
		if file.Status == "R" || file.Status == "C" {
			if len(tokens) < 2 {
				return nil, errors.New("Incomplete Git rename")
			}
			file.PreviousPath, file.Path = file.Path, tokens[0]
			tokens = tokens[1:]
		}
		if _, ok := indices[file.Path]; !ok {
			indices[file.Path] = len(files)
			files = append(files, file)
		}
	}
	for len(tokens) > 1 {
		fields := strings.SplitN(tokens[0], "\t", 3)
		tokens = tokens[1:]
		if len(fields) != 3 {
			return nil, errors.New("Invalid Git line counts")
		}
		path := fields[2]
		if path == "" {
			if len(tokens) < 3 {
				return nil, errors.New("Incomplete Git rename statistics")
			}
			path, tokens = tokens[1], tokens[2:]
		}
		if index, ok := indices[path]; ok {
			f := &files[index]
			f.Binary = fields[0] == "-" || fields[1] == "-"
			if !f.Binary {
				f.Added, _ = strconv.Atoi(fields[0])
				f.Deleted, _ = strconv.Atoi(fields[1])
			}
		}
	}
	var missing []int
	for _, path := range untracked {
		if _, ok := indices[path]; path == "" || ok {
			continue
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		f, ok := counts[path]
		if !ok {
			f = File{Path: path, Status: "?"}
			missing = append(missing, len(files))
		}
		files = append(files, f)
	}
	if err := scanReviewFiles(ctx, len(missing), func(i int) {
		f := &files[missing[i]]
		f.Added, f.Binary = countUntrackedLines(filepath.Join(root, f.Path))
	}); err != nil {
		return nil, err
	}
	if counts != nil {
		for _, i := range missing {
			counts[files[i].Path] = files[i]
		}
	}
	return files, nil
}

func countUntrackedLines(path string) (int, bool) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > 2*1024*1024 {
		return 0, false
	}
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 {
		return 0, false
	}
	return lineStats(data)
}
func lineStats(data []byte) (int, bool) {
	if len(data) == 0 {
		return 0, false
	}
	probe := data
	if len(probe) > 8192 {
		probe = probe[:8192]
	}
	if bytes.IndexByte(probe, 0) >= 0 {
		return 0, true
	}
	lines := bytes.Count(data, []byte{'\n'})
	if data[len(data)-1] != '\n' {
		lines++
	}
	return lines, false
}

func RepositoryHistory(repo string) (History, error) {
	root, err := Root(repo)
	if err != nil {
		return History{}, err
	}
	result := History{Commits: []Commit{}, Refs: []string{}}
	commits, err := git(root, "log", "--no-show-signature", "-z", "-20", "--format=%H%x00%h%x00%s%x00%an%x00%aI")
	if err != nil {
		if _, headErr := git(root, "rev-parse", "--verify", "HEAD"); headErr == nil {
			return History{}, err
		}
	}
	if err == nil {
		fields := strings.Split(commits, "\x00")
		for i := 0; i+4 < len(fields); i += 5 {
			if fields[i] != "" {
				result.Commits = append(result.Commits, Commit{Hash: fields[i], ShortHash: fields[i+1], Subject: fields[i+2], Author: fields[i+3], Date: fields[i+4]})
			}
		}
	}
	refs, err := git(root, "for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes", "refs/tags")
	if err != nil {
		return History{}, err
	}
	for _, ref := range strings.Split(strings.TrimSpace(refs), "\n") {
		if ref != "" {
			result.Refs = append(result.Refs, ref)
		}
	}
	return result, nil
}

var hunk = regexp.MustCompile(`^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@`)

func Parse(patch string) Diff {
	d := Diff{Lines: []Line{}}
	hash := sha256.Sum256([]byte(patch))
	d.Hash = hex.EncodeToString(hash[:])
	old, new := 0, 0
	active := false
	combined := false
	for _, s := range strings.Split(strings.TrimSuffix(patch, "\n"), "\n") {
		if strings.HasPrefix(s, "@@@") {
			combined = true
		}
		if combined {
			d.Lines = append(d.Lines, Line{Kind: model.LineKindMeta, Text: s})
			continue
		}
		if m := hunk.FindStringSubmatch(s); m != nil {
			old, _ = strconv.Atoi(m[1])
			new, _ = strconv.Atoi(m[2])
			active = true
			d.Lines = append(d.Lines, Line{Kind: model.LineKindHunk, Text: s})
			continue
		}
		if !active {
			switch {
			case strings.HasPrefix(s, "Binary files "), s == "GIT binary patch":
				d.Binary = true
			case strings.HasPrefix(s, "old mode "), strings.HasPrefix(s, "new mode "), strings.HasPrefix(s, "rename from "), strings.HasPrefix(s, "rename to "), strings.HasPrefix(s, "similarity index "), strings.HasPrefix(s, "* Unmerged path "):
				d.Metadata = append(d.Metadata, s)
			}
			continue
		}
		if s == "" {
			continue
		}
		line := Line{Text: s[1:]}
		switch s[0] {
		case '+':
			line.Kind = model.LineKindAdd
			line.New = new
			new++
			d.Added++
		case '-':
			line.Kind = model.LineKindDelete
			line.Old = old
			old++
			d.Deleted++
		case ' ':
			line.Kind = model.LineKindContext
			line.Old = old
			line.New = new
			old++
			new++
		case '\\':
			line.Kind = model.LineKindMeta
			line.Text = s
		default:
			continue
		}
		d.Lines = append(d.Lines, line)
	}
	return d
}
func readUntracked(repo, path string) ([]byte, error) {
	root, err := os.OpenRoot(repo)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	info, err := root.Lstat(path)
	if err != nil {
		return nil, err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		target, err := root.Readlink(path)
		return []byte(target), err
	}
	const limit = 2 * 1024 * 1024
	f, err := root.OpenFile(path, openReadOnlyNoFollow, 0)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err = f.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("Not a regular file")
	}
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if len(data) > limit {
		return nil, errUntrackedTooLarge
	}
	return data, err
}

func ReadDiff(q Query) (Diff, error) {
	v, err := readReviewInputs(q.Repo, false)
	if err != nil {
		return Diff{}, err
	}
	q.Repo = v.root
	d, err := v.review("diff", q)
	if err != nil {
		return Diff{}, err
	}
	return d.(Diff), nil
}

func readDiffForFile(q Query, file File) (Diff, string, error) {
	args, err := comparison(q)
	if err != nil {
		return Diff{}, "", err
	}
	return diffForComparison(q, file, args)
}

func diffForComparison(q Query, file File, args []string) (Diff, string, error) {
	return diffForComparisonContext(context.Background(), q, file, args)
}
func diffForComparisonContext(ctx context.Context, q Query, file File, args []string) (Diff, string, error) {
	diff, patch, err := filePatchContext(ctx, q, file, args)
	if err == nil {
		setDiffEditable(q, file, &diff, patch)
	}
	return diff, patch, err
}

func setDiffEditable(q Query, file File, diff *Diff, patch string) {
	if !diff.Binary && len(diff.Lines) > 0 && editableComparison(q.Mode) && file.Status != "U" && utf8.ValidString(patch) {
		path, pathErr := agentPath(q.Repo, q.Path)
		if pathErr == nil {
			info, statErr := os.Lstat(path)
			diff.CanEdit = statErr == nil && editableFile(info)
		}
	}
}

func patchCommand() []string {
	return []string{"-c", "diff.noprefix=false", "-c", "diff.mnemonicprefix=false", "-c", "color.ui=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--find-renames", "--unified=5"}
}

func modifiedFileDiff(ctx context.Context, q Query) (Diff, bool) {
	if workspaceRelativePath(q.Path, false) != nil || ctx.Err() != nil {
		return Diff{}, false
	}
	args := append(patchCommand(), "--raw", "-z")
	switch q.Mode {
	case "working", "":
		args = append(args, "HEAD")
	case "staged":
		args = append(args, "--cached")
	case "unstaged":
	default:
		return Diff{}, false
	}
	root, err := RootWithContext(ctx, q.Repo)
	if err != nil || !sameDirectory(resolveRealPath(q.Repo), resolveRealPath(root)) {
		return Diff{}, false
	}
	q.Repo = root
	out, err := gitWithContext(ctx, 15*time.Second, root, append(args, "--", q.Path)...)
	if err != nil {
		return Diff{}, false
	}
	header, rest, ok := strings.Cut(out, "\x00")
	if !ok || !strings.HasPrefix(header, ":100") || !strings.HasSuffix(header, " M") {
		return Diff{}, false
	}
	patch, ok := strings.CutPrefix(rest, q.Path+"\x00\x00")
	if !ok || !strings.HasPrefix(patch, "diff --git ") {
		return Diff{}, false
	}
	diff := Parse(patch)
	setDiffEditable(q, File{Path: q.Path, Status: "M"}, &diff, patch)
	return diff, true
}

func filePatch(q Query, file File, args []string) (Diff, string, error) {
	return filePatchContext(context.Background(), q, file, args)
}
func filePatchContext(ctx context.Context, q Query, file File, args []string) (Diff, string, error) {
	if file.Status == "?" {
		data, err := readUntracked(q.Repo, q.Path)
		if err != nil {
			return Diff{}, "", err
		}
		hash := sha256.Sum256(data)
		if bytes.ContainsRune(data, 0) || !utf8.Valid(data) {
			return Diff{Lines: []Line{}, Hash: hex.EncodeToString(hash[:]), Binary: true}, "", nil
		}
		if len(data) == 0 {
			return Diff{Lines: []Line{}, Hash: hex.EncodeToString(hash[:])}, "", nil
		}
		lines := strings.Split(strings.TrimSuffix(string(data), "\n"), "\n")
		var patch strings.Builder
		fmt.Fprintf(&patch, "@@ -0,0 +1,%d @@\n", len(lines))
		for _, l := range lines {
			patch.WriteByte('+')
			patch.WriteString(l)
			patch.WriteByte('\n')
		}
		if len(data) > 0 && !bytes.HasSuffix(data, []byte("\n")) {
			patch.WriteString("\\ No newline at end of file\n")
		}
		raw := patch.String()
		return Parse(raw), raw, nil
	}
	args = append(append(patchCommand(), args...), "--", q.Path)
	if file.PreviousPath != "" {
		args = append(args, file.PreviousPath)
	}
	patch, e := gitWithContext(ctx, 15*time.Second, q.Repo, args...)
	if e != nil {
		return Diff{}, "", e
	}
	return Parse(patch), patch, nil
}
