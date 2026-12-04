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
)

type WatchResult struct {
	Paths   []string `json:"paths,omitempty"`
	Version uint64   `json:"version"`
	Changed bool     `json:"changed"`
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
	root, err := Root(repo)
	if err != nil {
		return WatchResult{}, err
	}
	w, err := h.acquire(root)
	if err != nil {
		return WatchResult{}, err
	}
	return w.wait(ctx, since)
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
	onStop      func()
	pending     map[string]bool
	paths       []string
	previous    uint64
	rawCh       chan struct{}
	stopCh      chan struct{}
	doneCh      chan struct{}
	osWatch     platformWatch

	mu          sync.Mutex
	stopped     bool
	version     uint64
	fingerprint string
	notifyCh    chan struct{}
	lastAccess  time.Time
	activeWait  int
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
	watchRoot := resolveRealPath(root)
	watchGitDir := resolveRealPath(gitDir)
	fp := computeRepoFingerprint(root, gitDir)
	w := &repoWatcher{
		root:        root,
		gitDir:      gitDir,
		watchRoot:   watchRoot,
		watchGitDir: watchGitDir,
		onStop:      onStop,
		rawCh:       make(chan struct{}, 1),
		stopCh:      make(chan struct{}),
		doneCh:      make(chan struct{}),
		version:     watchVersionSeq.Add(1),
		fingerprint: fp,
		notifyCh:    make(chan struct{}),
		lastAccess:  time.Now(),
	}
	paths := []string{watchRoot}
	if watchGitDir != "" && !isSubpath(watchRoot, watchGitDir) {
		paths = append(paths, watchGitDir)
	}
	osWatch, err := startPlatformWatch(paths, func(eventPaths []string) {
		if w.hasRelevantEvent(eventPaths) {
			w.mu.Lock()
			if w.pending == nil {
				w.pending = map[string]bool{}
			}
			for _, p := range eventPaths {
				rel, e := filepath.Rel(w.watchRoot, p)
				if e == nil && filepath.IsLocal(rel) && !shouldIgnoreWorktreePath(rel) && !strings.HasPrefix(rel, ".git/") {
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
			w.checkAndNotify()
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

func (w *repoWatcher) checkAndNotify() {
	w.mu.Lock()
	pending := w.pending
	w.pending = nil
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
	fp := computeRepoFingerprint(w.root, w.gitDir)
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.stopped || fp == "" || (fp == w.fingerprint && len(pending) == 0) {
		return
	}
	w.paths = nil
	for p := range pending {
		w.paths = append(w.paths, p)
	}
	w.previous = w.version
	w.fingerprint = fp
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
		v := w.version
		w.mu.Unlock()
		return WatchResult{Version: v, Changed: false}, nil
	}
	if w.version != since {
		v := w.version
		paths := w.paths
		if since != w.previous {
			paths = []string{"."}
		}
		w.mu.Unlock()
		return WatchResult{Version: v, Changed: true, Paths: paths}, nil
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
		v := w.version
		paths := w.paths
		if since != w.previous {
			paths = []string{"."}
		}
		stopped := w.stopped
		w.mu.Unlock()
		if stopped {
			return WatchResult{Version: v, Changed: false}, nil
		}
		return WatchResult{Version: v, Changed: v != since, Paths: paths}, nil
	case <-timer.C:
		w.mu.Lock()
		v := w.version
		w.mu.Unlock()
		return WatchResult{Version: v, Changed: v != since}, nil
	case <-ctx.Done():
		return WatchResult{}, ctx.Err()
	}
}

func computeRepoFingerprint(root, gitDir string) string {
	h := sha256.New()
	head, _ := gitWithTimeout(5*time.Second, root, "rev-parse", "--verify", "HEAD")
	fmt.Fprintf(h, "head:%s\n", strings.TrimSpace(head))

	if gitDir != "" {
		for _, name := range []string{"HEAD", "index", "MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "packed-refs"} {
			if info, err := os.Stat(filepath.Join(gitDir, name)); err == nil {
				fmt.Fprintf(h, "git:%s:%d:%d\n", name, info.Size(), info.ModTime().UnixNano())
			}
		}
	}

	status, err := gitWithTimeout(5*time.Second, root, "status", "--porcelain=v1", "-z", "-uall", "--branch")
	if err != nil {
		return ""
	}
	h.Write([]byte("status:"))
	h.Write([]byte(status))
	h.Write([]byte{'\n'})

	entries := strings.Split(status, "\x00")
	statCount := 0
	for i := 0; i < len(entries) && statCount < 500; i++ {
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
		statCount++
		if info, err := os.Lstat(filepath.Join(root, filepath.FromSlash(relPath))); err == nil {
			fmt.Fprintf(h, "f:%s:%d:%d:%d\n", relPath, info.Size(), info.ModTime().UnixNano(), info.Mode())
		} else {
			fmt.Fprintf(h, "f:%s:missing\n", relPath)
		}
	}
	return hex.EncodeToString(h.Sum(nil))
}
