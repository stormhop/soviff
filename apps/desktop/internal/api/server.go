package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"sync"
)

type API struct {
	Store     *Store
	Harness   *Harness
	Pick      func() (string, error)
	Copy      func(string) error
	Export    func(string, string) (bool, error)
	Initial   string
	SignIn    func(context.Context, string, []string) error
	gitWrites sync.Map
}
type Request struct {
	Query
	GitAction
	LineEdit
	Agent AgentRequest `json:"agent"`
	Notes Notes        `json:"notes"`
	Text  string       `json:"text"`
}

func (a *API) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" {
		http.Error(w, "JSON POST required", 405)
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		u, e := url.Parse(origin)
		if e != nil || u.Host != r.Host {
			http.Error(w, "Origin rejected", 403)
			return
		}
	}
	var req Request
	if e := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2*1024*1024)).Decode(&req); e != nil {
		http.Error(w, "Invalid request", 400)
		return
	}
	var result any
	var err error
	switch strings.TrimPrefix(r.URL.Path, "/api/") {
	case "project/open", "project/init":
		result, err = openProjectFolder(req.Repo, r.URL.Path == "/api/project/init")
	case "git/state", "git/preview", "git/index", "git/commit", "git/push", "git/remote", "git/edit-preview", "git/edit":
		result, err = a.handleGit(r.Context(), strings.TrimPrefix(r.URL.Path, "/api/git/"), req)
	case "agent/providers", "agent/configure", "agent/check-provider", "agent/models", "agent/sessions", "agent/session", "agent/start", "agent/cancel":
		if a.Harness == nil {
			err = errors.New("Agent harness is unavailable")
			break
		}
		switch strings.TrimPrefix(r.URL.Path, "/api/") {
		case "agent/providers":
			result, err = a.Harness.Providers()
		case "agent/configure":
			err = a.Harness.Configure(req.Agent)
			result = true
		case "agent/check-provider":
			result, err = a.Harness.CheckProvider(r.Context(), req.Agent)
		case "agent/models":
			result, err = a.Harness.Models(r.Context(), req.Agent)
		case "agent/sessions":
			result, err = a.Harness.Sessions(req.Agent.Repo)
		case "agent/session":
			result, err = a.Harness.Session(req.Agent.ID)
		case "agent/start":
			result, err = a.Harness.Start(req.Agent)
		case "agent/cancel":
			err = a.Harness.Cancel(req.Agent.ID)
			result = true
		}
	case "agent/sign-in":
		switch {
		case a.SignIn == nil:
			err = errors.New("Copy the sign-in command and run it in a terminal")
		case len(req.Agent.Providers) != 1:
			err = errors.New("Select one CLI provider")
		default:
			var binary string
			var args []string
			binary, args, err = loginCommand(req.Agent.Providers[0])
			if err == nil {
				err = a.SignIn(r.Context(), binary, args)
			}
			result = err == nil
		}
	case "preferences":
		p := a.Store.Preferences()
		if a.Initial != "" {
			p.Repo = a.Initial
		}
		result = p
	case "status":
		var s Snapshot
		s, err = Status(req.Query)
		if err == nil && req.Mode != "task" {
			err = a.Store.Remember(s.Repo)
		}
		result = s
	case "history":
		result, err = RepositoryHistory(req.Repo)
	case "diff":
		result, err = ReadDiff(req.Query)
	case "load":
		result, err = a.Store.Load(req.Query)
	case "save":
		err = a.Store.Save(req.Query, req.Notes)
		result = true
	case "pick":
		if a.Pick == nil {
			err = errors.New("Enter the repository path in preview mode")
		} else {
			result, err = a.Pick()
		}
	case "export":
		if a.Export == nil {
			err = errors.New("Native export unavailable")
		} else {
			result, err = a.Export(req.Path, req.Text)
		}
	case "copy":
		if a.Copy == nil {
			err = errors.New("Native clipboard is unavailable in preview mode")
		} else {
			err = a.Copy(req.Text)
			result = true
		}
	default:
		http.NotFound(w, r)
		return
	}
	if err != nil {
		w.WriteHeader(400)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}
	json.NewEncoder(w).Encode(result)
}
