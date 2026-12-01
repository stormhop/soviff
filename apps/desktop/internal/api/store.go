package api

import "github.com/stormhop/hunklo/apps/desktop/internal/state"

type Store struct {
	Dir string
}

func NewStore() (*Store, error) {
	s, err := state.NewStore()
	if err != nil {
		return nil, err
	}
	return &Store{Dir: s.Dir}, nil
}

func (s *Store) backend() *state.Store {
	return &state.Store{Dir: s.Dir}
}

func (s *Store) key(q Query) (string, error) {
	root, err := Root(q.Repo)
	if err != nil {
		return "", err
	}
	scope := root + "\x00" + q.Mode + "\x00" + q.Base
	if q.Mode == "commit" || q.Mode == "turn" {
		args, err := comparison(Query{Repo: root, Mode: q.Mode, Base: q.Base, Head: q.Head})
		if err != nil {
			return "", err
		}
		scope = root + "\x00" + q.Mode + "\x00" + args[0] + "\x00" + args[1]
	}
	return state.ScopeKey(scope), nil
}

func (s *Store) write(name string, v any) error {
	return s.backend().WriteJSON(name, v)
}

func (s *Store) Load(q Query) (Notes, error) {
	key, err := s.key(q)
	if err != nil {
		return Notes{Comments: []Comment{}, Viewed: map[string]string{}}, err
	}
	return s.backend().LoadByKey(key)
}

func (s *Store) Save(q Query, n Notes) error {
	key, err := s.key(q)
	if err != nil {
		return err
	}
	return s.backend().SaveByKey(key, n)
}

func (s *Store) Preferences() Preferences {
	return s.backend().Preferences()
}

func (s *Store) Remember(repo string) error {
	return s.backend().Remember(repo)
}
