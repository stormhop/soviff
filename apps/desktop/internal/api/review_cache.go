package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/errgroup"
	"golang.org/x/sync/singleflight"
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
type untrackedKey struct {
	repo         string
	version      [32]byte
	watchVersion uint64
}

type reviewReadCache struct {
	inputs  singleflight.Group
	counts  map[untrackedKey]map[string]File
	mu      sync.Mutex
	entries map[reviewReadKey]reviewReadEntry
}

type reviewInputs struct {
	deferCounts      bool
	counts           map[string]File
	untrackedVersion [32]byte
	conflicts        map[string]conflictFile
	root             string
	gitDir           string
	branch           string
	head             string
	branches         []string
	remoteRefs       map[string]bool
	untracked        []string
	config           string
	version          [32]byte
}

func readReviewInputs(repo string, publish bool) (reviewInputs, error) {
	return readReviewInputsContext(context.Background(), repo, publish)
}
func readReviewInputsContext(ctx context.Context, repo string, publish bool) (reviewInputs, error) {
	var v reviewInputs
	if repo == "" {
		return v, errors.New("Choose a Git repository")
	}
	var info, state, refs string
	var group errgroup.Group
	fetch := func(target *string, args ...string) {
		group.Go(func() error {
			out, err := gitWithContext(ctx, 15*time.Second, repo, args...)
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
		root, err := RootWithContext(ctx, repo)
		if err != nil {
			return v, err
		}
		v.root, v.gitDir = root, strings.TrimPrefix(paths, root+"\n")
	}
	key := sha256.New()

	fmt.Fprintln(key, info, state, refs, v.config)
	pending := sha256.New()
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
		if ctx.Err() != nil {
			return v, ctx.Err()
		}
		if path != "" {
			full := filepath.Join(v.root, path)
			if line[0] == '?' {
				fmt.Fprintln(pending, path)
				if info, e := os.Lstat(full); e == nil {
					fmt.Fprintln(pending, info.Size(), info.ModTime().UnixNano(), info.Mode())
				}
			} else {
				stamp(full)
			}
		}
	}
	copy(v.untrackedVersion[:], pending.Sum(nil))
	key.Write(v.untrackedVersion[:])
	copy(v.version[:], key.Sum(nil))
	return v, nil
}

func (a *API) readReview(route string, q Query) (any, error) {
	return a.readReviewContext(context.Background(), route, q)
}

func (a *API) reviewInputs(ctx context.Context, repo string) (reviewInputs, error) {
	for {
		if ctx.Err() != nil {
			return reviewInputs{}, ctx.Err()
		}
		result := a.reviewReads.inputs.DoChan(repo, func() (any, error) {
			v, err := readReviewInputsContext(ctx, repo, true)
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			return v, err
		})
		select {
		case <-ctx.Done():
			return reviewInputs{}, ctx.Err()
		case r := <-result:
			if r.Shared && (errors.Is(r.Err, context.Canceled) || errors.Is(r.Err, context.DeadlineExceeded)) {
				continue
			}
			if r.Err != nil {
				return reviewInputs{}, r.Err
			}
			return r.Val.(reviewInputs), nil
		}
	}
}

func (a *API) readReviewContext(ctx context.Context, route string, q Query) (any, error) {
	publish := route == "git/state" || route == "git/summary"
	v, err := a.reviewInputs(ctx, q.Repo)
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
	scope := q
	scope.Path = ""
	status := cache.entries[reviewReadKey{"status", scope}]
	statsKey := untrackedKey{v.root, v.untrackedVersion, watchVersion}
	previous := cache.counts[statsKey]
	cache.mu.Unlock()
	cacheable := q.Mode != "branch" && ((q.Mode != "turn" && q.Mode != "commit") || (fullObjectID(q.Head) && (q.Base == "" || fullObjectID(q.Base))))
	if cacheable && ok && entry.version == v.version && entry.watchVersion == watchVersion {
		return entry.data, nil
	}
	if route == "diff" && cacheable && status.version == v.version && status.watchVersion == watchVersion {
		if snapshot, ok := status.data.(Snapshot); ok {
			return v.reviewContext(ctx, route, q, snapshot.Files)
		}
	}
	v.deferCounts = route == "git/summary" && len(v.untracked) > 256
	cacheStats := !v.deferCounts && len(v.untracked) > 0 && len(v.untracked) <= 20000 && (publish || route == "status" && (q.Mode == "" || q.Mode == "working" || q.Mode == "unstaged" || q.Mode == "task"))
	if cacheStats {
		v.counts = make(map[string]File, len(v.untracked))
		for path, file := range previous {
			v.counts[path] = file
		}
	}
	var data any
	if publish {
		data, err = gitPublishStateContext(ctx, v)
		if err == nil {
			next, err := readReviewInputsContext(ctx, q.Repo, true)
			if err != nil {
				return nil, err
			}
			if next.version != v.version {
				return nil, withErrorCode("git_checkout_changed", errors.New("The checkout changed while Git was reading it. Refresh and try again"))
			}
		}
	} else {
		data, err = v.reviewContext(ctx, route, q, nil)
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
	if cacheStats {
		if len(cache.counts) >= 3 || cache.counts == nil {
			cache.counts = make(map[untrackedKey]map[string]File)
		}
		cache.counts[statsKey] = v.counts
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
	return v.reviewContext(context.Background(), route, q, nil)
}
func (v reviewInputs) reviewContext(ctx context.Context, route string, q Query, cached []File) (any, error) {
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
	if cached != nil {
		return comparisonDiffContext(ctx, q, cached, args)
	}
	var files []File
	if q.Mode == "turn" {
		files, err = turnChanges(v.root, args[0], args[1])
	} else {
		var untracked []string
		if q.Mode == "" || q.Mode == "working" || q.Mode == "task" || q.Mode == "unstaged" {
			untracked = v.untracked
		}
		if route == "diff" {
			for _, path := range untracked {
				if path == q.Path {
					return comparisonDiffContext(ctx, q, []File{{Path: path, Status: "?"}}, args)
				}
			}
			untracked = nil
		}
		files, err = comparisonFilesContext(ctx, v.root, args, untracked, v.counts)
	}
	if err != nil {
		return nil, err
	}
	if route == "diff" {
		return comparisonDiffContext(ctx, q, files, args)
	}
	return snapshotForComparison(q, v.root, v.branch, v.head, v.branches, args, files), nil
}

func comparisonDiff(q Query, files []File, args []string) (Diff, error) {
	return comparisonDiffContext(context.Background(), q, files, args)
}
func comparisonDiffContext(ctx context.Context, q Query, files []File, args []string) (Diff, error) {
	for _, file := range files {
		if file.Path != q.Path {
			continue
		}
		diff, _, err := diffForComparisonContext(ctx, q, file, args)
		if err == nil && q.Mode == "turn" && len(diff.Lines) == 0 && len(diff.Metadata) == 0 {
			diff.Metadata = []string{"Staging changed"}
		}
		return diff, err
	}
	return Diff{}, errors.New("File is no longer in this comparison. Refresh the review.")
}
