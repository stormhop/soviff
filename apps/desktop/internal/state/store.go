package state

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type Store struct {
	Dir string
	mu  sync.Mutex
}

func NewStore() (*Store, error) {
	d, e := os.UserConfigDir()
	if e != nil {
		return nil, e
	}
	return &Store{Dir: filepath.Join(d, "Soviff")}, nil
}

func ScopeKey(scope string) string {
	h := sha256.Sum256([]byte(scope))
	return hex.EncodeToString(h[:]) + ".json"
}

func (s *Store) WriteJSON(name string, v any) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.writeLocked(name, v)
}

func (s *Store) writeLocked(name string, v any) error {
	if e := os.MkdirAll(s.Dir, 0700); e != nil {
		return e
	}
	b, e := json.MarshalIndent(v, "", "  ")
	if e != nil {
		return e
	}
	f, e := os.CreateTemp(s.Dir, ".review-*")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if e = f.Chmod(0600); e == nil {
		_, e = f.Write(b)
	}
	if closeErr := f.Close(); e == nil {
		e = closeErr
	}
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), filepath.Join(s.Dir, name))
}

func (s *Store) LoadByKey(key string) (model.Notes, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := model.Notes{Comments: []model.Comment{}, Viewed: map[string]string{}}
	b, e := os.ReadFile(filepath.Join(s.Dir, key))
	if os.IsNotExist(e) {
		return n, nil
	}
	if e != nil {
		return n, e
	}
	e = json.Unmarshal(b, &n)
	return n, e
}

func (s *Store) SaveByKey(key string, n model.Notes) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(n.Comments) > 5000 {
		return errors.New("Too many comments")
	}
	return s.writeLocked(key, n)
}

func (s *Store) isManagedWorktree(repo string) bool {
	if s.Dir == "" || repo == "" {
		return false
	}
	root := filepath.Clean(filepath.Join(s.Dir, "worktrees"))
	target := filepath.Clean(repo)
	if resolved, err := filepath.EvalSymlinks(root); err == nil {
		root = resolved
	}
	if resolved, err := filepath.EvalSymlinks(target); err == nil {
		target = resolved
	}
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)))
}

func (s *Store) Preferences() model.Preferences {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := model.Preferences{Recent: []string{}}
	b, e := os.ReadFile(filepath.Join(s.Dir, "preferences.json"))
	if e == nil {
		_ = json.Unmarshal(b, &p)
	}
	filtered := make([]string, 0, len(p.Recent))
	for _, v := range p.Recent {
		if v != "" && !s.isManagedWorktree(v) {
			filtered = append(filtered, v)
		}
	}
	p.Recent = filtered
	if s.isManagedWorktree(p.Repo) {
		if len(filtered) > 0 {
			p.Repo = filtered[0]
		} else {
			p.Repo = ""
		}
	}
	return p
}

func (s *Store) Remember(repo string) error {
	if s.isManagedWorktree(repo) {
		return nil
	}
	p := s.Preferences()
	p.Repo = repo
	recent := []string{repo}
	for _, v := range p.Recent {
		if v != repo && len(recent) < 8 {
			recent = append(recent, v)
		}
	}
	p.Recent = recent
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.writeLocked("preferences.json", p)
}
