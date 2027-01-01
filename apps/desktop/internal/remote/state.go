package remote

import (
	"encoding/json"
	"os"
	"path/filepath"
)

type savedState struct {
	Enabled bool `json:"enabled"`
}

func (s Source) readState() (savedState, bool) {
	var saved savedState
	if s.State == "" {
		return saved, false
	}
	raw, err := os.ReadFile(s.State)
	if err != nil || json.Unmarshal(raw, &saved) != nil {
		return savedState{}, false
	}
	return saved, true
}

func (s Source) writeState(saved savedState) {
	if s.State == "" {
		return
	}
	raw, err := json.Marshal(saved)
	if err != nil {
		return
	}
	temp, err := os.CreateTemp(filepath.Dir(s.State), ".remote-*")
	if err != nil {
		return
	}
	defer os.Remove(temp.Name())
	_, err = temp.Write(raw)
	if closed := temp.Close(); err != nil || closed != nil {
		return
	}
	_ = os.Rename(temp.Name(), s.State)
}
