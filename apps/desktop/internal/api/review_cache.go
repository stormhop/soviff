package api

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"golang.org/x/sync/errgroup"
)

type reviewReadKey struct {
	route string
	query Query
}
type reviewReadEntry struct {
	version      [32]byte
	watchVersion uint64
	data         any
}
type reviewReadCache struct {
	mu      sync.Mutex
	entries map[reviewReadKey]reviewReadEntry
}

type reviewInputs struct {
	conflicts  map[string]conflictFile
	root       string
	gitDir     string
	branch     string
	head       string
	branches   []string
	remoteRefs map[string]bool
	untracked  []string
	config     string
	version    [32]byte
}

func readReviewInputs(repo string, publish bool) (reviewInputs, error) {
	var v reviewInputs
	if repo == "" {
		return v, errors.New("Choose a Git repository")
	}
	var info, state, refs string
	var group errgroup.Group
	fetch := func(target *string, args ...string) {
		group.Go(func() error {
			out, err := git(repo, args...)
			*target = out
			return err
		})
	}
	fetch(&info, "rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir")
	fetch(&state, "--no-optional-locks", "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all")
	fetch(&refs, "for-each-ref", "--format=%(refname) %(refname:short) %(objectname)", "refs/heads", "refs/remotes", "refs/tags")
	if publish {
		fetch(&v.config, "config", "--null", "--list")
	}
	if err := group.Wait(); err != nil {
		return v, err
	}
	paths := strings.TrimSuffix(info, "\n")
	v.root, v.gitDir, _ = strings.Cut(paths, "\n")
	if strings.Count(paths, "\n") != 1 {
		root, err := Root(repo)
		if err != nil {
			return v, err
		}
		v.root, v.gitDir = root, strings.TrimPrefix(paths, root+"\n")
	}
	key := sha256.New()

	fmt.Fprintln(key, info, state, refs, v.config)
	stamp := func(path string) {
		if st, err := os.Lstat(path); err == nil {
			fmt.Fprintln(key, st.Size(), st.ModTime().UnixNano(), st.Mode())
		}
	}
	stamp(filepath.Join(v.gitDir, "index"))
	stamp(filepath.Join(v.gitDir, "config"))
	stamp(filepath.Join(v.gitDir, "info", "attributes"))
	v.branches = []string{}
	v.remoteRefs = map[string]bool{}
	for line := range strings.SplitSeq(strings.TrimSuffix(refs, "\n"), "\n") {
		if f := strings.Fields(line); len(f) == 3 && !strings.HasPrefix(f[0], "refs/tags/") {
			v.branches = append(v.branches, f[1])
			if publish && strings.HasPrefix(f[0], "refs/remotes/") {
				v.remoteRefs[strings.TrimPrefix(f[0], "refs/remotes/")] = true
			}
		}
	}
	tokens := strings.Split(state, "\x00")
	for i := 0; i < len(tokens); i++ {
		line := tokens[i]
		var path string
		switch {
		case strings.HasPrefix(line, "# branch.oid "):
			v.head = strings.TrimPrefix(line, "# branch.oid ")
			if v.head == "(initial)" {
				v.head = ""
			}
		case strings.HasPrefix(line, "# branch.head "):
			v.branch = strings.TrimPrefix(line, "# branch.head ")
			if v.branch == "(detached)" {
				v.branch = ""
			}
		case strings.HasPrefix(line, "? "):
			path = line[2:]
			v.untracked = append(v.untracked, path)
		case strings.HasPrefix(line, "1 "), strings.HasPrefix(line, "2 "), strings.HasPrefix(line, "u "):
			fields := 9
			if line[0] == '2' {
				fields = 10
				i++
			}
			if line[0] == 'u' {
				fields = 11
			}
			if parts := strings.SplitN(line, " ", fields); len(parts) == fields {
				path = parts[fields-1]
				if publish && line[0] == 'u' {
					if v.conflicts == nil {
						v.conflicts = make(map[string]conflictFile)
					}
					v.conflicts[path] = conflictFromStatus(parts)
				}
			}
		}
		if path != "" {
			stamp(filepath.Join(v.root, path))
		}
	}
	copy(v.version[:], key.Sum(nil))
	return v, nil
}

func (a *API) readReview(route string, q Query) (any, error) {
	publish := route == "git/state"
	v, err := readReviewInputs(q.Repo, publish)
	if err != nil {
		return nil, err
	}
	if publish {
		selected, err := filepath.EvalSymlinks(q.Repo)
		if err != nil {
			return nil, err
		}
		selected, err = filepath.Abs(selected)
		if err != nil || v.root != selected {
			return nil, errors.New("The selected checkout has moved. Reopen its Git repository")
		}
	}
	q.Repo = v.root
	var watchVersion uint64
	hub := a.watchHub()
	hub.mu.Lock()
	watcher := hub.watchers[v.root]
	hub.mu.Unlock()
	if watcher != nil {
		watcher.mu.Lock()
		watchVersion = watcher.version
		watcher.mu.Unlock()
	}
	key := reviewReadKey{route, q}
	cache := &a.reviewReads
	cache.mu.Lock()
	entry, ok := cache.entries[key]
	cache.mu.Unlock()
	cacheable := q.Mode != "branch" && ((q.Mode != "turn" && q.Mode != "commit") || (fullObjectID(q.Head) && (q.Base == "" || fullObjectID(q.Base))))
	if cacheable && ok && entry.version == v.version && entry.watchVersion == watchVersion {
		return entry.data, nil
	}
	var data any
	if publish {
		data, err = gitPublishStateFromInputs(v)
		if err == nil {
			next, err := readReviewInputs(q.Repo, true)
			if err != nil {
				return nil, err
			}
			if next.version != v.version {
				return nil, withErrorCode("git_checkout_changed", errors.New("The checkout changed while Git was reading it. Refresh and try again"))
			}
		}
	} else {
		data, err = v.review(route, q)
	}
	if err != nil {
		return nil, err
	}
	if !cacheable {
		return data, nil
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if cache.entries == nil || len(cache.entries) >= 16 {
		cache.entries = make(map[reviewReadKey]reviewReadEntry)
	}
	cache.entries[key] = reviewReadEntry{v.version, watchVersion, data}
	return data, nil
}

func fullObjectID(s string) bool {
	if len(s) != 40 && len(s) != 64 {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

func (v reviewInputs) review(route string, q Query) (any, error) {
	var args []string
	var err error
	if (q.Mode == "" || q.Mode == "working") && v.head != "" {
		args = []string{v.head}
	} else {
		args, err = comparison(q)
	}
	if err != nil {
		return nil, err
	}
	var files []File
	if q.Mode == "turn" {
		files, err = turnChanges(v.root, args[0], args[1])
	} else {
		var untracked []string
		if q.Mode == "" || q.Mode == "working" || q.Mode == "task" || q.Mode == "unstaged" {
			untracked = v.untracked
		}
		files, err = readComparisonFiles(v.root, args, untracked)
	}
	if err != nil {
		return nil, err
	}
	if route == "diff" {
		return comparisonDiff(q, files, args)
	}
	return snapshotForComparison(q, v.root, v.branch, v.head, v.branches, args, files), nil
}

func comparisonDiff(q Query, files []File, args []string) (Diff, error) {
	for _, file := range files {
		if file.Path != q.Path {
			continue
		}
		diff, _, err := diffForComparison(q, file, args)
		if err == nil && q.Mode == "turn" && len(diff.Lines) == 0 && len(diff.Metadata) == 0 {
			diff.Metadata = []string{"Staging changed"}
		}
		return diff, err
	}
	return Diff{}, errors.New("File is no longer in this comparison. Refresh the review.")
}
