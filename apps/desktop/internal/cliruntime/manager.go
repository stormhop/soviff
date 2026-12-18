package cliruntime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/mod/semver"
)

type Status struct {
	External        bool   `json:"external,omitempty"`
	Version         string `json:"version,omitempty"`
	Latest          string `json:"latest,omitempty"`
	UpdateAvailable bool   `json:"updateAvailable,omitempty"`
	Operation       string `json:"operation,omitempty"`
	Phase           string `json:"phase,omitempty"`
	Downloaded      int64  `json:"downloaded,omitempty"`
	Total           int64  `json:"total,omitempty"`
	Error           string `json:"error,omitempty"`
}

type InstallMode int

const (
	Install InstallMode = iota
	Update
	Automatic
)

type operation struct {
	Status
	cancel    context.CancelFunc
	automatic bool
	stopped   bool
}

type Manager struct {
	ctx     context.Context
	root    string
	lookup  func(context.Context, string) (release, error)
	probe   func(context.Context, string, string, string, string) error
	changed func(bool)
	mu      sync.Mutex
	wg      sync.WaitGroup
	next    uint64
	jobs    map[string]*operation
}

func New(ctx context.Context, stateDir string, changed func(bool)) *Manager {
	if absolute, err := filepath.Abs(stateDir); err == nil {
		stateDir = absolute
	}
	return &Manager{
		ctx: ctx, root: filepath.Join(stateDir, "agent-runtimes"), lookup: latestRelease,
		jobs: make(map[string]*operation), changed: changed,
	}
}

func binaryIn(dir, kind string) string {
	if runtime.GOOS == "windows" {
		name := kind + ".exe"
		if kind == "codex" {
			return filepath.Join(dir, "bin", name)
		}
		return filepath.Join(dir, name)
	}
	if kind == "codex" {
		return filepath.Join(dir, "bin", "codex")
	}
	return filepath.Join(dir, kind)
}

func (m *Manager) Installed(kind string) (binary, version string) {
	if m == nil || !Supported(kind) {
		return "", ""
	}
	root := filepath.Join(m.root, kind)
	generation, err := currentGeneration(root)
	if err != nil || filepath.Base(generation) != generation {
		return "", ""
	}
	version, id, ok := strings.Cut(generation, "--")
	if !ok || !validVersion(version) || id == "" {
		return "", ""
	}
	binary = binaryIn(filepath.Join(root, generation), kind)
	info, err := os.Stat(binary)
	if err != nil || !info.Mode().IsRegular() || runtime.GOOS != "windows" && info.Mode()&0111 == 0 {
		return "", ""
	}
	return binary, version
}

func (m *Manager) RipgrepDir() string {
	binary, _ := m.Installed("codex")
	if binary == "" {
		return ""
	}
	dir := filepath.Join(filepath.Dir(filepath.Dir(binary)), "codex-path")
	name := "rg"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	info, err := os.Stat(filepath.Join(dir, name))
	if err != nil || !info.Mode().IsRegular() || runtime.GOOS != "windows" && info.Mode()&0111 == 0 {
		return ""
	}
	return dir
}

func (m *Manager) Status(kind string) Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	var status Status
	if job := m.jobs[kind]; job != nil {
		status = job.Status
	}
	_, status.Version = m.Installed(kind)
	status.UpdateAvailable = status.Version != "" && status.Latest != "" &&
		semver.Compare("v"+status.Latest, "v"+status.Version) > 0
	return status
}

func (m *Manager) Start(kind string, mode InstallMode) error {
	automatic := mode == Automatic
	if !Supported(kind) {
		return errors.New("Agent runtime is unavailable on this host")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.ctx.Err(); err != nil {
		return err
	}
	if job := m.jobs[kind]; job != nil && job.cancel != nil {
		if automatic {
			return nil
		}
		return errors.New("A download is already running")
	}
	ctx, cancel := context.WithTimeout(m.ctx, 20*time.Minute)
	m.next++
	job := &operation{
		Status: Status{Operation: strconv.FormatUint(m.next, 10), Phase: "checking"},
		cancel: cancel, automatic: automatic,
	}
	m.jobs[kind] = job
	m.wg.Go(func() {
		defer cancel()
		if m.changed != nil {
			before, _ := m.Installed(kind)
			m.changed(false)
			defer func() {
				after, _ := m.Installed(kind)
				m.changed(before != after)
			}()
		}
		err := m.install(ctx, kind, mode, job)
		m.mu.Lock()
		defer m.mu.Unlock()
		job.cancel = nil
		switch {
		case job.stopped:
			job.Phase = ""
		case errors.Is(ctx.Err(), context.Canceled) && err != nil:
			job.Phase = "cancelled"
		case err != nil:
			job.Phase, job.Error = "failed", err.Error()
		default:
			job.Phase = ""
		}
	})
	return nil
}

func (m *Manager) Cancel(kind, id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if job := m.jobs[kind]; job != nil && job.Operation == id && job.cancel != nil {
		job.Phase = "cancelling"
		job.cancel()
	}
}

func (m *Manager) StopAutomatic() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, job := range m.jobs {
		if job.automatic && job.cancel != nil {
			if job.Phase == "cancelling" {
				continue
			}
			job.stopped = true
			job.Phase = "cancelling"
			job.cancel()
		}
	}
}

func (m *Manager) Wait() {
	m.mu.Lock()
	m.mu.Unlock()
	m.wg.Wait()
}

func runtimeLockPath(root string) string {
	if runtime.GOOS == "windows" {
		return filepath.Join(filepath.Dir(root), "."+filepath.Base(root)+".install.lock")
	}
	return filepath.Join(root, ".install.lock")
}

func (m *Manager) install(ctx context.Context, kind string, mode InstallMode, job *operation) error {
	root := filepath.Join(m.root, kind)
	if err := os.MkdirAll(root, 0700); err != nil {
		return err
	}
	lock, err := os.OpenFile(runtimeLockPath(root), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := lockFileExclusive(lock); err != nil {
		return errors.New("This runtime is being installed by another Soviff process")
	}

	if err := cleanStaging(root); err != nil {
		return err
	}
	pruneOldGenerations(root, obsoleteGenerationMaxAge)
	lookupCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	r, err := m.lookup(lookupCtx, kind)
	cancel()
	if err != nil {
		return err
	}
	_, installed := m.Installed(kind)
	m.mu.Lock()
	job.Latest = r.version
	m.mu.Unlock()
	if mode != Install && (installed == "" || semver.Compare("v"+r.version, "v"+installed) <= 0) {
		return nil
	}
	if installed != "" && semver.Compare("v"+r.version, "v"+installed) < 0 {
		return fmt.Errorf("Installed version %s is newer than %s", installed, r.version)
	}
	attemptsPath := filepath.Join(root, ".auto-update.json")
	attempts := readAttempts(attemptsPath, r.version)
	if mode == Automatic {
		if attempts.Declined || attempts.Count >= 3 ||
			attempts.Count > 0 && time.Since(attempts.Last) < time.Hour<<uint(attempts.Count-1) {
			return nil
		}
		attempts.Count++
		attempts.Last = time.Now()
		if err := saveAttempts(attemptsPath, attempts); err != nil {
			return err
		}
	}
	err = m.publish(ctx, kind, root, r, job)
	if errors.Is(ctx.Err(), context.Canceled) && m.ctx.Err() == nil && err != nil {
		m.mu.Lock()
		stopped := job.stopped
		m.mu.Unlock()
		if stopped {
			attempts.Count--
			attempts.Last = time.Time{}
		} else {
			attempts.Declined = true
		}
		_ = saveAttempts(attemptsPath, attempts)
	}
	return err
}

const obsoleteGenerationMaxAge = 24 * time.Hour

func cleanStaging(root string) error {
	entries, err := os.ReadDir(root)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.IsDir() && strings.HasPrefix(entry.Name(), ".stage-") {
			if err := os.RemoveAll(filepath.Join(root, entry.Name())); err != nil {
				return err
			}
		}
	}
	return nil
}

func pruneOldGenerations(root string, maxAge time.Duration) {
	current, _ := currentGeneration(root)
	entries, err := os.ReadDir(root)
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if !entry.IsDir() || name == current || strings.HasPrefix(name, ".") {
			continue
		}
		version, id, ok := strings.Cut(name, "--")
		if !ok || !validVersion(version) || id == "" {
			continue
		}
		info, err := entry.Info()
		if err != nil || time.Since(info.ModTime()) < maxAge {
			continue
		}
		_ = os.RemoveAll(filepath.Join(root, name))
	}
}

type updateAttempts struct {
	Version  string
	Count    int
	Last     time.Time
	Declined bool
}

func readAttempts(path, version string) updateAttempts {
	var attempts updateAttempts
	if data, err := os.ReadFile(path); err == nil && json.Unmarshal(data, &attempts) == nil &&
		attempts.Version == version && attempts.Count >= 0 {
		return attempts
	}
	return updateAttempts{Version: version}
}

func saveAttempts(path string, attempts updateAttempts) error {
	data, err := json.Marshal(attempts)
	if err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".attempt-")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.Write(data)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

func (m *Manager) publish(ctx context.Context, kind, root string, r release, job *operation) error {
	stage, err := os.MkdirTemp(root, ".stage-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	tree := filepath.Join(stage, "runtime")
	if err := os.Mkdir(tree, 0700); err != nil {
		return err
	}
	binary := binaryIn(tree, kind)
	asset := binary
	if r.archive {
		asset = filepath.Join(stage, "runtime.tar.gz")
	}
	progress := func(phase string, done, total int64) {
		m.mu.Lock()
		defer m.mu.Unlock()
		if job.Phase != "cancelling" {
			job.Phase, job.Downloaded, job.Total = phase, done, total
		}
	}
	progress("downloading", 0, r.size)
	if err := download(ctx, r, asset, func(done, total int64) {
		progress("downloading", done, total)
	}); err != nil {
		return err
	}
	if r.archive {
		progress("extracting", 0, 0)
		if err := unpack(ctx, asset, tree); err != nil {
			return err
		}
		if kind == "agy" {
			if err := os.Rename(filepath.Join(tree, "antigravity"), binary); err != nil {
				return err
			}
		}
	}
	progress("verifying", 0, 0)
	if err := os.Chmod(binary, 0700); err != nil {
		return err
	}
	profile := filepath.Join(stage, "profile")
	if err := os.Mkdir(profile, 0700); err != nil {
		return err
	}
	probeRuntime := m.probe
	if probeRuntime == nil {
		probeRuntime = probe
	}
	if err := probeRuntime(ctx, kind, binary, r.version, profile); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	generation := r.version + "--" + strings.TrimPrefix(filepath.Base(stage), ".stage-")
	pointer := filepath.Join(stage, "current")
	if runtime.GOOS != "windows" {
		if err := os.Symlink(generation, pointer); err != nil {
			return err
		}
	}
	target := filepath.Join(root, generation)
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := os.Rename(tree, target); err != nil {
		return err
	}
	previous, _ := currentGeneration(root)
	var publishErr error
	if runtime.GOOS == "windows" {
		publishErr = publishCurrent(root, generation)
	} else {
		publishErr = os.Rename(pointer, filepath.Join(root, "current"))
	}
	if publishErr != nil {
		_ = os.RemoveAll(target)
		return publishErr
	}
	if previous != "" && previous != generation {
		now := time.Now()
		_ = os.Chtimes(filepath.Join(root, previous), now, now)
	}
	return nil
}

func currentGeneration(root string) (string, error) {
	if runtime.GOOS == "windows" {
		data, err := os.ReadFile(filepath.Join(root, "current.txt"))
		return strings.TrimSpace(string(data)), err
	}
	return os.Readlink(filepath.Join(root, "current"))
}

func publishCurrent(root, generation string) error {
	tmp := filepath.Join(root, ".current-"+strconv.FormatInt(time.Now().UnixNano(), 10)+".tmp")
	if err := os.WriteFile(tmp, []byte(generation), 0600); err != nil {
		return err
	}
	if err := os.Rename(tmp, filepath.Join(root, "current.txt")); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

func (m *Manager) Remove(kind string) error {
	if !Supported(kind) {
		return errors.New("Agent runtime is unavailable on this host")
	}
	m.mu.Lock()
	if job := m.jobs[kind]; job != nil && job.cancel != nil {
		m.mu.Unlock()
		return errors.New("Wait for the current download to finish")
	}
	delete(m.jobs, kind)
	m.mu.Unlock()

	root := filepath.Join(m.root, kind)
	if _, err := os.Stat(root); os.IsNotExist(err) {
		return nil
	} else if err != nil {
		return err
	}
	lock, err := os.OpenFile(runtimeLockPath(root), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	if err := lockFileExclusive(lock); err != nil {
		lock.Close()
		return errors.New("This runtime is being installed by another Soviff process")
	}
	err = os.RemoveAll(root)
	lock.Close()
	if err != nil {
		return err
	}
	if m.changed != nil {
		m.changed(true)
	}
	return nil
}

func (m *Manager) Owns(binary string) bool {
	if m == nil || !filepath.IsAbs(binary) {
		return false
	}
	relative, err := filepath.Rel(m.root, binary)
	return err == nil && relative != "." && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))
}
