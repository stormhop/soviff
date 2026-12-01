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
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
)

var errDiffTooLarge = errors.New("Diff exceeds 4 MB. Select a smaller comparison.")
var errUntrackedTooLarge = errors.New("File exceeds the 2 MB preview limit")

type limitedBuffer struct {
	data bytes.Buffer
	err  error
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if b.data.Len()+len(p) > 4*1024*1024 {
		b.err = errDiffTooLarge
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

func git(repo string, args ...string) (string, error) {
	return gitWithTimeout(15*time.Second, repo, args...)
}

func gitWithTimeout(timeout time.Duration, repo string, args ...string) (string, error) {
	return gitWithContext(context.Background(), timeout, repo, args...)
}

func gitWithContext(parent context.Context, timeout time.Duration, repo string, args ...string) (string, error) {
	return gitCommand(parent, timeout, repo, nil, nil, args...)
}

func gitCommand(parent context.Context, timeout time.Duration, repo string, stdin io.Reader, extraEnv []string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", append([]string{"--no-pager", "--literal-pathspecs", "-c", "core.quotepath=false", "-c", "core.fsmonitor=false", "-C", repo}, args...)...)
	cmd.Env = append(repositoryEnvironment(), "GIT_TERMINAL_PROMPT=0", "GIT_OPTIONAL_LOCKS=0", "LC_ALL=C")
	cmd.Env = append(cmd.Env, extraEnv...)
	cmd.Stdin = stdin
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return os.ErrProcessDone
		}
		return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
	cmd.WaitDelay = 3 * time.Second
	var out limitedBuffer
	var stderr bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if out.err != nil {
			return "", out.err
		}
		if ctx.Err() != nil {
			return "", errors.New("Git timed out")
		}
		return "", fmt.Errorf("%s: %w", strings.TrimSpace(stderr.String()), err)
	}
	return out.data.String(), nil
}
func Root(path string) (string, error) {
	if path == "" {
		return "", errors.New("Choose a Git repository")
	}
	p, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	s, err := git(p, "rev-parse", "--show-toplevel")
	return strings.TrimSpace(s), err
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
	case "commit":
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
	root, e := Root(q.Repo)
	if e != nil {
		return Snapshot{}, e
	}
	q.Repo = root
	args, e := comparison(q)
	if e != nil {
		return Snapshot{}, e
	}
	s := Snapshot{Repo: root, Files: []File{}, Branches: []string{}}
	branch, _ := git(root, "symbolic-ref", "--short", "-q", "HEAD")
	s.Branch = strings.TrimSpace(branch)
	if s.Branch == "" {
		s.Branch = "Detached HEAD"
	}
	head, _ := git(root, "rev-parse", "--verify", "HEAD")
	s.Head = strings.TrimSpace(head)
	refs, _ := git(root, "for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes")
	for _, ref := range strings.Split(strings.TrimSpace(refs), "\n") {
		if ref != "" {
			s.Branches = append(s.Branches, ref)
		}
	}
	if q.Mode == "branch" || q.Mode == "commit" || q.Mode == "task" {
		s.Base = args[0]
	}
	if q.Mode == "branch" {
		s.Target = strings.TrimSpace(head)
	} else if q.Mode == "commit" {
		s.Target = args[1]
	}
	diffArgs := append([]string{"diff", "--no-ext-diff", "--no-textconv", "--find-renames", "--name-status", "-z"}, args...)
	names, e := git(root, append(diffArgs, "--")...)
	if e != nil {
		return s, e
	}
	parts := strings.Split(names, "\x00")
	seen := make(map[string]bool)
	for i := 0; i+1 < len(parts); {
		file := File{Status: parts[i], Path: parts[i+1]}
		i += 2
		if strings.HasPrefix(file.Status, "R") || strings.HasPrefix(file.Status, "C") {
			if i >= len(parts) || parts[i] == "" {
				return s, errors.New("Git returned an incomplete rename")
			}
			file.Status = file.Status[:1]
			file.PreviousPath, file.Path = file.Path, parts[i]
			i++
		}
		if !seen[file.Path] {
			s.Files = append(s.Files, file)
			seen[file.Path] = true
		}
	}
	if q.Mode == "working" || q.Mode == "" || q.Mode == "unstaged" || q.Mode == "task" {
		u, e := git(root, "ls-files", "--others", "--exclude-standard", "-z")
		if e != nil {
			return s, e
		}
		for _, p := range strings.Split(u, "\x00") {
			if p != "" && !seen[p] {
				s.Files = append(s.Files, File{Path: p, Status: "?"})
			}
		}
	}
	return s, nil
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
			d.Lines = append(d.Lines, Line{Kind: "meta", Text: s})
			continue
		}
		if m := hunk.FindStringSubmatch(s); m != nil {
			old, _ = strconv.Atoi(m[1])
			new, _ = strconv.Atoi(m[2])
			active = true
			d.Lines = append(d.Lines, Line{Kind: "hunk", Text: s})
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
			line.Kind = "add"
			line.New = new
			new++
			d.Added++
		case '-':
			line.Kind = "delete"
			line.Old = old
			old++
			d.Deleted++
		case ' ':
			line.Kind = "context"
			line.Old = old
			line.New = new
			old++
			new++
		case '\\':
			line.Kind = "meta"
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
	f, err := root.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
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
	s, e := Status(q)
	if e != nil {
		return Diff{}, e
	}
	q.Repo = s.Repo
	var file *File
	for i := range s.Files {
		if s.Files[i].Path == q.Path {
			file = &s.Files[i]
			break
		}
	}
	if file == nil {
		return Diff{}, errors.New("File is no longer in this comparison. Refresh the review.")
	}
	diff, _, err := readDiffForFile(q, *file)
	return diff, err
}

func readDiffForFile(q Query, file File) (Diff, string, error) {
	diff, patch, err := filePatch(q, file)
	if err == nil && !diff.Binary && len(diff.Lines) > 0 && editableComparison(q.Mode) && file.Status != "U" && utf8.ValidString(patch) {
		path, pathErr := agentPath(q.Repo, q.Path)
		if pathErr == nil {
			info, statErr := os.Lstat(path)
			diff.CanEdit = statErr == nil && editableFile(info)
		}
	}
	return diff, patch, err
}

func filePatch(q Query, file File) (Diff, string, error) {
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
	args, e := comparison(q)
	if e != nil {
		return Diff{}, "", e
	}
	args = append(append([]string{"-c", "diff.noprefix=false", "-c", "diff.mnemonicprefix=false", "-c", "color.ui=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--find-renames", "--unified=5"}, args...), "--", q.Path)
	if file.PreviousPath != "" {
		args = append(args, file.PreviousPath)
	}
	patch, e := git(q.Repo, args...)
	if e != nil {
		return Diff{}, "", e
	}
	return Parse(patch), patch, nil
}
