package remote

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

type Task struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Title  string `json:"title"`
	State  string `json:"state"`
	Checks string `json:"checks,omitempty"`
	Branch string `json:"branch,omitempty"`
}
type Services interface {
	RemoteTasks(context.Context, string, string) ([]Task, error)
}

func (s *session) tasks(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("service")
	allowed := name == "GitHub" && s.GitHub || name == "GitLab" && s.GitLab || name == "Jira" && s.Jira
	source, ok := s.agents.(Services)
	if !ok || !allowed || s.ctx.Err() != nil {
		w.WriteHeader(403)
		return
	}
	ctx, cancel := context.WithTimeout(s.ctx, 20*time.Second)
	defer cancel()
	target := s.Project
	if id := r.URL.Query().Get("project"); s.Project == store.ApplicationScope {
		if id == "" || id == store.ApplicationScope || id == store.ScratchScope {
			w.WriteHeader(403)
			return
		}
		target = id
	} else if id != "" && id != target {
		w.WriteHeader(403)
		return
	}
	tasks, err := source.RemoteTasks(ctx, target, name)
	if err != nil || ctx.Err() != nil {
		w.WriteHeader(503)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(tasks)
}
