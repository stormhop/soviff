package api

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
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
	watchVersion uint64
}

type fileStamp struct {
	size     int64
	modified int64
	mode     os.FileMode
}

type untrackedCounts struct {
	stamps map[string]fileStamp
	files  map[string]File
}

func (c untrackedCounts) reuse(stamps map[string]fileStamp, changed []string) map[string]File {
	counts := make(map[string]File, len(stamps))
	if len(c.files) == 0 {
		return counts
	}
	dirty := make(map[string]bool, len(changed))
	for _, path := range changed {
		if path == "." || path == "" {
			return counts
		}
		dirty[filepath.ToSlash(path)] = true
	}
	for path, file := range c.files {
		stamp, exists := stamps[path]
		previous, known := c.stamps[path]
		if !exists || !known || stamp != previous {
			continue
		}
		if len(dirty) != 0 && changedInTree(path, dirty) {
			continue
		}
		counts[path] = file
	}
	return counts
}

func changedInTree(path string, dirty map[string]bool) bool {
	for !dirty[path] {
		i := strings.LastIndexByte(path, '/')
		if i < 0 {
			return false
		}
		path = path[:i]
	}
	return true
}

func scanReviewFiles(ctx context.Context, count int, visit func(int)) error {
	scan := func(start, end int) {
		for i := start; i < end && ctx.Err() == nil; i++ {
			visit(i)
		}
	}
	workers := min(4, runtime.GOMAXPROCS(0), count/64)
	if workers < 2 {
		scan(0, count)
	} else {
		var group sync.WaitGroup
		for i := range workers {
			group.Go(func() { scan(count*i/workers, count*(i+1)/workers) })
		}
		group.Wait()
	}
	return ctx.Err()
}

type reviewReadCache struct {
	inputs  singleflight.Group
	counts  map[untrackedKey]untrackedCounts
	mu      sync.Mutex
	entries map[reviewReadKey]reviewReadEntry
}

type reviewInputs struct {
	deferCounts bool
	counts      map[string]File
	stamps      map[string]fileStamp
	conflicts   map[string]conflictFile
	root        string
	gitDir      string
	branch      string
	head        string
	branches    []string
	remoteRefs  map[string]bool
	untracked   []string
	hidden      []string
	config      string
	version     [32]byte
	checkout    [32]byte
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
	fetch(&state, "--no-optional-locks", "status", "--porcelain=v2", "--branch", "--no-ahead-behind", "-z", "--untracked-files=all")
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
	v.root, v.gitDir = filepath.FromSlash(v.root), filepath.FromSlash(v.gitDir)
	key, checkout := sha256.New(), sha256.New()
	both := io.MultiWriter(key, checkout)

	fmt.Fprintln(key, state)
	fmt.Fprintln(both, info, refs, v.config)
	stamp := func(target io.Writer, path string) {
		if st, err := os.Lstat(path); err == nil {
			fmt.Fprintln(target, st.Size(), st.ModTime().UnixNano(), st.Mode())
		}
	}
	stamp(both, filepath.Join(v.gitDir, "index"))
	stamp(both, filepath.Join(v.gitDir, "config"))
	stamp(both, filepath.Join(v.gitDir, "info", "attributes"))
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
	commonDir := ""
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
			if strings.HasSuffix(path, "/") {
				if commonDir == "" {
					commonDir = commonGitDir(v.gitDir)
				}
				if linkedWorktreeAt(commonDir, filepath.Join(v.root, path)) {
					continue
				}
			}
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
		if path != "" && line[0] != '?' {
			stamp(key, filepath.Join(v.root, path))
		}
	}
	v.untracked, v.hidden = limitUntracked(v.untracked, untrackedListLimit)
	fmt.Fprintln(checkout, v.head, v.branch)
	copy(v.version[:], key.Sum(nil))
	copy(v.checkout[:], checkout.Sum(nil))
	return v, nil
}

func (v *reviewInputs) stampUntracked(ctx context.Context, retain bool) error {
	if len(v.untracked) == 0 || v.deferCounts {
		return nil
	}
	key := sha256.New()
	key.Write(v.version[:])
	stamps := make([]fileStamp, len(v.untracked))
	if err := scanReviewFiles(ctx, len(v.untracked), func(i int) {
		info, err := os.Lstat(filepath.Join(v.root, v.untracked[i]))
		if err != nil {
			stamps[i].size = -1
			return
		}
		stamps[i] = fileStamp{info.Size(), info.ModTime().UnixNano(), info.Mode()}
	}); err != nil {
		return err
	}
	if retain && len(stamps) <= 20000 {
		v.stamps = make(map[string]fileStamp, len(stamps))
	}
	var record [20]byte
	for i, info := range stamps {
		binary.LittleEndian.PutUint64(record[:], uint64(info.size))
		binary.LittleEndian.PutUint64(record[8:], uint64(info.modified))
		binary.LittleEndian.PutUint32(record[16:], uint32(info.mode))
		key.Write(record[:])
		if v.stamps != nil && info.size >= 0 {
			v.stamps[v.untracked[i]] = info
		}
	}
	copy(v.version[:], key.Sum(nil))
	return nil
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
	if route == "diff" {
		if diff, ok := modifiedFileDiff(ctx, q); ok {
			return diff, nil
		}
	}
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
		if err != nil || !sameDirectory(v.root, selected) {
			return nil, errors.New("The selected checkout has moved. Reopen its Git repository")
		}
	}
	q.Repo = v.root
	v.deferCounts = route == "git/summary" && len(v.untracked) > 256
	if err := v.stampUntracked(ctx, true); err != nil {
		return nil, err
	}
	if route == "git/summary" && !v.deferCounts {
		route = "git/state"
	}
	var watchVersion, priorVersion uint64
	var changed []string
	hub := a.watchHub()
	hub.mu.Lock()
	watcher := hub.watchers[v.root]
	hub.mu.Unlock()
	if watcher != nil {
		watcher.mu.Lock()
		watchVersion = watcher.version
		priorVersion = watcher.previous
		changed = watcher.paths
		watcher.mu.Unlock()
	}
	key := reviewReadKey{route, q}
	cache := &a.reviewReads
	cache.mu.Lock()
	entry, ok := cache.entries[key]
	scope := q
	scope.Path = ""
	status := cache.entries[reviewReadKey{"status", scope}]
	statsKey := untrackedKey{v.root, watchVersion}
	previous, found := cache.counts[statsKey]
	if !found && priorVersion != 0 && len(changed) != 0 {
		previous = cache.counts[untrackedKey{v.root, priorVersion}]
	} else {
		changed = nil
	}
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
	cacheStats := !v.deferCounts && v.stamps != nil && (publish || route == "status" && (q.Mode == "" || q.Mode == "working" || q.Mode == "unstaged" || q.Mode == "task"))
	if cacheStats {
		v.counts = previous.reuse(v.stamps, changed)
	}
	var data any
	if publish {
		data, err = gitPublishStateContext(ctx, v)
		if err == nil {
			next, err := readReviewInputsContext(ctx, q.Repo, true)
			if err != nil {
				return nil, err
			}
			next.deferCounts = v.deferCounts
			if err := next.stampUntracked(ctx, false); err != nil {
				return nil, err
			}
			if next.checkout != v.checkout {
				return nil, checkoutChangedError()
			}
			if next.version != v.version {
				return data, nil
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
		if _, ok := cache.counts[statsKey]; !ok && (len(cache.counts) >= 3 || cache.counts == nil) {
			cache.counts = make(map[untrackedKey]untrackedCounts)
		}
		cache.counts[statsKey] = untrackedCounts{v.stamps, v.counts}
	}
	cache.entries[key] = reviewReadEntry{v.version, watchVersion, data}
	return data, nil
}

func checkoutChangedError() error {
	return withErrorCode("git_checkout_changed", errors.New("The checkout changed while Git was reading it. Refresh and try again"))
}

func interruptedReadError(err error) error {
	var exit *exec.ExitError
	if errors.As(err, &exit) && exit.ExitCode() == -1 {
		return checkoutChangedError()
	}
	return err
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
			if q.Path != "" && slices.Contains(v.hidden, q.Path) {
				untracked = append(slices.Clone(untracked), q.Path)
			}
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
