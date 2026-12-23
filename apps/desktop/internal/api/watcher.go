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
	"sync/atomic"
	"time"
)

var watchVersionSeq atomic.Uint64

const (
	watchDebounce    = 150 * time.Millisecond
	watchMaxDebounce = 400 * time.Millisecond
	watchPollTimeout = 15 * time.Second
	watchIdleExpiry  = 60 * time.Second
	watchMaxCheckGap = 60 * time.Second
	watchMaxSafety   = 5 * time.Minute
)

var (
	watchSafetyInterval    = 60 * time.Second
	startRepoPlatformWatch = startPlatformWatch
)

func watchCheckGap(lastCheck time.Duration) time.Duration {
	return min(3*lastCheck, watchMaxCheckGap)
}

func watchSafetyDelay(lastCheck time.Duration) time.Duration {
	return min(max(watchSafetyInterval, 20*lastCheck), watchMaxSafety)
}

type WatchResult struct {
	Paths   []string `json:"paths,omitempty"`
	Version uint64   `json:"version"`
	Changed bool     `json:"changed"`

	state repoState
}

type repoState struct {
	fingerprint string
	head        string
	status      string
	index       string
	files       map[string]string
	truncated   bool
}

type platformWatch interface {
	Close()
}

type RepoWatchHub struct {
	mu       sync.Mutex
	closed   bool
	watchers map[string]*repoWatcher
}

func NewRepoWatchHub() *RepoWatchHub {
	return &RepoWatchHub{
		watchers: make(map[string]*repoWatcher),
	}
}

func (h *RepoWatchHub) Close() {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return
	}
	h.closed = true
	list := make([]*repoWatcher, 0, len(h.watchers))
	for _, w := range h.watchers {
		list = append(list, w)
	}
	h.watchers = make(map[string]*repoWatcher)
	h.mu.Unlock()

	for _, w := range list {
		w.stop()
	}
}

func (h *RepoWatchHub) Watch(ctx context.Context, repo string, since uint64) (WatchResult, error) {
	h.mu.Lock()
	w := h.watchers[repo]
	h.mu.Unlock()
	if w == nil || w.isStopped() {
		root, err := Root(repo)
		if err != nil {
			return WatchResult{}, err
		}
		if w, err = h.acquire(root); err != nil {
			return WatchResult{}, err
		}
	}
	return w.wait(ctx, since)
}

func (h *RepoWatchHub) Recheck(repo string) {
	root, err := Root(repo)
	if err != nil {
		return
	}
	h.mu.Lock()
	w := h.watchers[root]
	h.mu.Unlock()
	if w != nil {
		select {
		case w.recheckCh <- struct{}{}:
		default:
		}
	}
}

func (h *RepoWatchHub) acquire(root string) (*repoWatcher, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return nil, errors.New("Repository watcher is closed")
	}
	if existing, ok := h.watchers[root]; ok && !existing.isStopped() {
		existing.touch()
		return existing, nil
	}
	w, err := newRepoWatcher(root, func() {
		h.mu.Lock()
		if h.watchers[root] != nil && h.watchers[root].isStopped() {
			delete(h.watchers, root)
		}
		h.mu.Unlock()
	})
	if err != nil {
		return nil, err
	}
	h.watchers[root] = w
	return w, nil
}

type repoWatcher struct {
	root        string
	gitDir      string
	watchRoot   string
	watchGitDir string
	commonDir   string
	watchCommon string
	onStop      func()
	pending     map[string]bool
	refsChanged bool
	fullCheck   bool
	scanFiles   bool
	paths       []string
	previous    uint64
	rawCh       chan struct{}
	recheckCh   chan struct{}
	stopCh      chan struct{}
	doneCh      chan struct{}
	osWatch     platformWatch

	mu         sync.Mutex
	stopped    bool
	version    uint64
	state      repoState
	notifyCh   chan struct{}
	lastAccess time.Time
	activeWait int
}

func resolveRealPath(p string) string {
	if p == "" {
		return ""
	}
	if real, err := filepath.EvalSymlinks(p); err == nil {
		return filepath.Clean(real)
	}
	return filepath.Clean(p)
}

func newRepoWatcher(root string, onStop func()) (*repoWatcher, error) {
	gitDir, err := resolveGitDir(root)
	if err != nil {
		return nil, err
	}
	commonDir := resolveCommonDir(root, gitDir)
	watchRoot := resolveRealPath(root)
	watchGitDir := resolveRealPath(gitDir)
	watchCommon := resolveRealPath(commonDir)
	if watchCommon == watchGitDir {
		commonDir, watchCommon = "", ""
	}
	state := readRepoState(root, gitDir, commonDir)
	w := &repoWatcher{
		root:        root,
		gitDir:      gitDir,
		watchRoot:   watchRoot,
		watchGitDir: watchGitDir,
		commonDir:   commonDir,
		watchCommon: watchCommon,
		onStop:      onStop,
		rawCh:       make(chan struct{}, 1),
		recheckCh:   make(chan struct{}, 1),
		stopCh:      make(chan struct{}),
		doneCh:      make(chan struct{}),
		version:     watchVersionSeq.Add(1),
		state:       state,
		notifyCh:    make(chan struct{}),
		lastAccess:  time.Now(),
	}
	paths := []string{watchRoot}
	if watchCommon != "" && !isSubpath(watchRoot, watchCommon) {
		paths = append(paths, watchCommon)
	}
	if watchGitDir != "" && !isSubpath(watchRoot, watchGitDir) && (watchCommon == "" || !isSubpath(watchCommon, watchGitDir)) {
		paths = append(paths, watchGitDir)
	}
	osWatch, err := startRepoPlatformWatch(paths, func(eventPaths []string) {
		if w.hasRelevantEvent(eventPaths) {
			w.mu.Lock()
			if w.pending == nil {
				w.pending = map[string]bool{}
			}
			if len(eventPaths) == 0 {
				w.fullCheck = true
				w.scanFiles = true
			}
			for _, p := range eventPaths {
				if isSubpath(w.watchGitDir, p) || w.watchCommon != "" && isSubpath(w.watchCommon, p) {
					base := w.watchCommon
					if base == "" {
						base = w.watchGitDir
					}
					if rel, err := filepath.Rel(base, p); err == nil && isCommonGitStatePath(filepath.ToSlash(rel)) {
						w.refsChanged = true
					}
					if w.hasRelevantEvent([]string{p}) {
						w.fullCheck = true
					}
					continue
				}
				rel, e := filepath.Rel(w.watchRoot, p)
				if e != nil || !filepath.IsLocal(rel) {
					w.fullCheck = true
				} else if !shouldIgnoreWorktreePath(rel) && !strings.HasPrefix(rel, ".git/") {
					w.pending[rel] = true
				}
			}
			w.mu.Unlock()
			w.signalRaw()
		}
	})
	if err != nil {
		return nil, err
	}
	w.osWatch = osWatch
	go w.loop()
	return w, nil
}

func resolveGitDir(root string) (string, error) {
	out, err := gitWithTimeout(5*time.Second, root, "rev-parse", "--absolute-git-dir")
	if err != nil {
		return "", err
	}
	return filepath.Clean(strings.TrimSpace(out)), nil
}

func resolveCommonDir(root, gitDir string) string {
	out, err := gitWithTimeout(5*time.Second, root, "rev-parse", "--path-format=absolute", "--git-common-dir")
	if err != nil {
		return gitDir
	}
	return filepath.Clean(strings.TrimSpace(out))
}

func isSubpath(parent, target string) bool {
	rel, err := filepath.Rel(parent, target)
	if err != nil {
		return false
	}
	return rel == "." || (!strings.HasPrefix(rel, ".."+string(os.PathSeparator)) && rel != "..")
}

func (w *repoWatcher) signalRaw() {
	select {
	case w.rawCh <- struct{}{}:
	default:
	}
}

func (w *repoWatcher) hasRelevantEvent(eventPaths []string) bool {
	if len(eventPaths) == 0 {
		return true
	}
	for _, raw := range eventPaths {
		if raw == "" {
			continue
		}
		cleaned := filepath.Clean(raw)
		if w.watchGitDir != "" && isSubpath(w.watchGitDir, cleaned) {
			rel, err := filepath.Rel(w.watchGitDir, cleaned)
			if err == nil && !shouldIgnoreGitPath(filepath.ToSlash(rel)) {
				return true
			}
			continue
		}
		if w.watchCommon != "" && isSubpath(w.watchCommon, cleaned) {
			rel, err := filepath.Rel(w.watchCommon, cleaned)
			if err == nil && isCommonGitStatePath(filepath.ToSlash(rel)) {
				return true
			}
			continue
		}
		if isSubpath(w.watchRoot, cleaned) {
			rel, err := filepath.Rel(w.watchRoot, cleaned)
			if err == nil && !shouldIgnoreWorktreePath(filepath.ToSlash(rel)) {
				return true
			}
			continue
		}
		return true
	}
	return false
}

func shouldIgnoreGitPath(rel string) bool {
	if rel == "." || rel == "" {
		return false
	}
	if rel == "index.lock" || rel == "HEAD.lock" || rel == "COMMIT_EDITMSG" || strings.HasSuffix(rel, ".lock") {
		return true
	}
	if strings.HasPrefix(rel, "objects/") || rel == "objects" {
		return true
	}
	if strings.HasPrefix(rel, "logs/") || rel == "logs" {
		return true
	}
	if strings.HasPrefix(rel, "hooks/") || strings.HasPrefix(rel, "info/") {
		return true
	}
	return false
}

func isCommonGitStatePath(rel string) bool {
	if rel == "." || strings.HasSuffix(rel, ".lock") {
		return false
	}
	return rel == "packed-refs" || rel == "config" || rel == "refs" || strings.HasPrefix(rel, "refs/")
}

func shouldIgnoreWorktreePath(rel string) bool {
	if rel == "." || rel == "" {
		return false
	}
	if strings.HasPrefix(rel, ".git/") || rel == ".git" {
		return shouldIgnoreGitPath(strings.TrimPrefix(rel, ".git/"))
	}
	parts := strings.Split(rel, "/")
	for _, p := range parts {
		switch p {
		case "node_modules", ".DS_Store", "__pycache__", ".pytest_cache":
			return true
		}
	}
	base := parts[len(parts)-1]
	if strings.HasSuffix(base, ".swp") || strings.HasSuffix(base, ".swo") || strings.HasSuffix(base, "~") {
		return true
	}
	return false
}

func (w *repoWatcher) touch() {
	w.mu.Lock()
	w.lastAccess = time.Now()
	w.mu.Unlock()
}

func (w *repoWatcher) isStopped() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.stopped
}

func (w *repoWatcher) stop() {
	w.mu.Lock()
	if w.stopped {
		w.mu.Unlock()
		<-w.doneCh
		return
	}
	w.stopped = true
	close(w.stopCh)
	close(w.notifyCh)
	w.mu.Unlock()

	if w.osWatch != nil {
		w.osWatch.Close()
	}
	<-w.doneCh
	if w.onStop != nil {
		w.onStop()
	}
}

func (w *repoWatcher) loop() {
	defer close(w.doneCh)
	idleTicker := time.NewTicker(15 * time.Second)
	defer idleTicker.Stop()

	var debounceTimer *time.Timer
	var debounceC <-chan time.Time
	var firstEvent time.Time

	stopTimer := func() {
		if debounceTimer != nil {
			if !debounceTimer.Stop() {
				select {
				case <-debounceTimer.C:
				default:
				}
			}
			debounceTimer = nil
			debounceC = nil
		}
		firstEvent = time.Time{}
	}
	defer stopTimer()

	var gapTimer *time.Timer
	var gapC <-chan time.Time
	stopGap := func() {
		if gapTimer != nil {
			gapTimer.Stop()
			gapTimer = nil
			gapC = nil
		}
	}
	defer stopGap()

	var lastDuration time.Duration
	lastEnd := time.Now()
	safety := time.NewTimer(watchSafetyDelay(0))
	defer safety.Stop()
	check := func() {
		stopGap()
		start := time.Now()
		w.checkAndNotify()
		lastEnd = time.Now()
		lastDuration = lastEnd.Sub(start)
		safety.Reset(watchSafetyDelay(lastDuration))
	}

	for {
		select {
		case <-w.stopCh:
			return
		case <-w.rawCh:
			now := time.Now()
			if firstEvent.IsZero() {
				firstEvent = now
				debounceTimer = time.NewTimer(watchDebounce)
				debounceC = debounceTimer.C
			} else if now.Sub(firstEvent) < watchMaxDebounce {
				if !debounceTimer.Stop() {
					select {
					case <-debounceTimer.C:
					default:
					}
				}
				debounceTimer.Reset(watchDebounce)
			}
		case <-debounceC:
			stopTimer()
			if wait := watchCheckGap(lastDuration) - time.Since(lastEnd); wait > 0 {
				if gapTimer == nil {
					gapTimer = time.NewTimer(wait)
					gapC = gapTimer.C
				}
			} else {
				check()
			}
		case <-gapC:
			check()
		case <-w.recheckCh:
			stopTimer()
			w.requireFullCheck()
			check()
		case <-safety.C:
			w.mu.Lock()
			wanted := w.activeWait > 0 || time.Since(w.lastAccess) < watchIdleExpiry
			w.mu.Unlock()
			if wanted {
				w.requireFullCheck()
				check()
			} else {
				safety.Reset(watchSafetyDelay(lastDuration))
			}
		case <-idleTicker.C:
			w.mu.Lock()
			expired := w.activeWait == 0 && time.Since(w.lastAccess) > watchIdleExpiry
			if expired && !w.stopped {
				w.stopped = true
				close(w.stopCh)
				close(w.notifyCh)
			}
			w.mu.Unlock()
			if expired {
				if w.osWatch != nil {
					w.osWatch.Close()
				}
				if w.onStop != nil {
					go w.onStop()
				}
				return
			}
		}
	}
}

func (w *repoWatcher) requireFullCheck() {
	w.mu.Lock()
	w.fullCheck = true
	w.mu.Unlock()
}

func (w *repoWatcher) checkAndNotify() {
	w.mu.Lock()
	pending := w.pending
	refsChanged := w.refsChanged
	fullCheck := w.fullCheck
	scanFiles := w.scanFiles
	w.pending = nil
	w.refsChanged = false
	w.fullCheck = false
	w.scanFiles = false
	w.mu.Unlock()
	names := make([]string, 0, len(pending))
	for name := range pending {
		names = append(names, name)
	}
	if len(names) > 0 {
		ignored, e := gitCommand(context.Background(), 3*time.Second, w.root, strings.NewReader(strings.Join(names, "\x00")+"\x00"), nil, "--no-literal-pathspecs", "check-ignore", "--stdin", "-z")
		if e == nil {
			for _, p := range strings.Split(ignored, "\x00") {
				delete(pending, p)
			}
		}
	}
	if len(pending) == 0 && !refsChanged && !fullCheck {
		return
	}
	state := readRepoState(w.root, w.gitDir, w.commonDir)
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.stopped || state.fingerprint == "" || (state.fingerprint == w.state.fingerprint && len(pending) == 0 && !refsChanged) {
		return
	}
	w.paths = nil
	for p := range pending {
		w.paths = append(w.paths, p)
	}
	if scanFiles {
		w.paths = append(w.paths, changedStateFiles(w.state, state)...)
	}
	w.previous = w.version
	w.state = state
	w.version = watchVersionSeq.Add(1)
	close(w.notifyCh)
	w.notifyCh = make(chan struct{})
}

func (w *repoWatcher) wait(ctx context.Context, since uint64) (WatchResult, error) {
	w.mu.Lock()
	if w.stopped {
		w.mu.Unlock()
		return WatchResult{}, errors.New("Repository watcher stopped")
	}
	w.lastAccess = time.Now()
	if since == 0 {
		v, state := w.version, w.state
		w.mu.Unlock()
		return WatchResult{Version: v, Changed: false, state: state}, nil
	}
	if w.version != since {
		v, state := w.version, w.state
		paths := w.paths
		if since != w.previous {
			paths = []string{"."}
		}
		w.mu.Unlock()
		return WatchResult{Version: v, Changed: true, Paths: paths, state: state}, nil
	}
	ch := w.notifyCh
	w.activeWait++
	w.mu.Unlock()

	defer func() {
		w.mu.Lock()
		w.activeWait--
		w.lastAccess = time.Now()
		w.mu.Unlock()
	}()

	timer := time.NewTimer(watchPollTimeout)
	defer timer.Stop()

	select {
	case <-ch:
		w.mu.Lock()
		v, state := w.version, w.state
		paths := w.paths
		if since != w.previous {
			paths = []string{"."}
		}
		stopped := w.stopped
		w.mu.Unlock()
		if stopped {
			return WatchResult{Version: v, Changed: false}, nil
		}
		return WatchResult{Version: v, Changed: v != since, Paths: paths, state: state}, nil
	case <-timer.C:
		w.mu.Lock()
		v, state := w.version, w.state
		paths := w.paths
		if since != w.previous {
			paths = []string{"."}
		}
		w.mu.Unlock()
		if v == since {
			paths = nil
		}
		return WatchResult{Version: v, Changed: v != since, Paths: paths, state: state}, nil
	case <-ctx.Done():
		return WatchResult{}, ctx.Err()
	}
}

func changedStateFiles(previous, next repoState) []string {
	if previous.truncated || next.truncated {
		return []string{"."}
	}
	var paths []string
	for path, stamp := range next.files {
		if previous.files[path] != stamp {
			paths = append(paths, path)
		}
	}
	for path := range previous.files {
		if _, listed := next.files[path]; !listed {
			paths = append(paths, path)
		}
	}
	return paths
}

func readRepoState(root, gitDir, commonDir string) repoState {
	var state repoState
	h := sha256.New()
	head, _ := gitWithTimeout(5*time.Second, root, "rev-parse", "--verify", "HEAD")
	state.head = strings.TrimSpace(head)
	fmt.Fprintf(h, "head:%s\n", state.head)

	if gitDir != "" {
		for _, name := range []string{"HEAD", "index", "MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer", "FETCH_HEAD", "config", "config.worktree", "packed-refs"} {
			if info, err := os.Stat(filepath.Join(gitDir, name)); err == nil {
				stamp := fmt.Sprintf("%d:%d", info.Size(), info.ModTime().UnixNano())
				if name == "index" {
					state.index = stamp
				}
				fmt.Fprintf(h, "git:%s:%s\n", name, stamp)
			}
		}
	}
	if commonDir != "" {
		for _, name := range []string{"packed-refs", "config", "FETCH_HEAD"} {
			if info, err := os.Stat(filepath.Join(commonDir, name)); err == nil {
				fmt.Fprintf(h, "common:%s:%d:%d\n", name, info.Size(), info.ModTime().UnixNano())
			}
		}
	}

	status, err := gitWithTimeout(5*time.Second, root, "status", "--porcelain=v1", "-z", "-uall", "--branch")
	if err != nil {
		return repoState{}
	}
	files := status
	if strings.HasPrefix(files, "## ") {
		_, files, _ = strings.Cut(files, "\x00")
	}
	sum := sha256.Sum256([]byte(files))
	state.status = hex.EncodeToString(sum[:])
	h.Write([]byte("status:"))
	h.Write([]byte(status))
	h.Write([]byte{'\n'})

	entries := strings.Split(status, "\x00")
	state.files = map[string]string{}
	for i := 0; i < len(entries); i++ {
		entry := entries[i]
		if len(entry) < 4 || strings.HasPrefix(entry, "## ") {
			continue
		}
		code := entry[:2]
		relPath := entry[3:]
		if (code[0] == 'R' || code[0] == 'C' || code[1] == 'R' || code[1] == 'C') && i+1 < len(entries) {
			i++
		}
		if relPath == "" {
			continue
		}
		if len(state.files) == 500 {
			state.truncated = true
			break
		}
		stamp := "missing"
		if info, err := os.Lstat(filepath.Join(root, filepath.FromSlash(relPath))); err == nil {
			stamp = fmt.Sprintf("%d:%d:%d", info.Size(), info.ModTime().UnixNano(), info.Mode())
		}
		state.files[relPath] = stamp
		fmt.Fprintf(h, "f:%s:%s\n", relPath, stamp)
	}
	state.fingerprint = hex.EncodeToString(h.Sum(nil))
	return state
}
