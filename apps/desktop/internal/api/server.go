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
	reviewReads         reviewReadCache
	eventClients        sync.Map
	Store               *Store
	Harness             *Harness
	Watcher             *RepoWatchHub
	Pick                func() (string, error)
	Copy                func(string) error
	Export              func(string, string) (bool, error)
	SyncMenu            func([]MenuCommand)
	Initial             string
	SignIn              func(context.Context, string, []string) error
	NotifyAuthorization func() (bool, error)
	indexUndos          sync.Map
	gitWrites           sync.Map
	watcherOnce         sync.Once
}

type Request struct {
	Repos      []string `json:"repos"`
	AuthMethod string   `json:"authMethod"`
	Undoable   bool     `json:"undoable"`
	ReadSeq    uint64   `json:"readSeq"`
	Query
	GitAction
	LineEdit
	Agent                 AgentRequest    `json:"agent"`
	Notes                 Notes           `json:"notes"`
	Text                  string          `json:"text"`
	ID                    string          `json:"id"`
	Title                 string          `json:"title"`
	Provider              string          `json:"provider"`
	Model                 *string         `json:"model"`
	Isolated              bool            `json:"isolated"`
	ConfirmWorktreeDelete bool            `json:"confirmWorktreeDelete"`
	Prompt                string          `json:"prompt"`
	Attachments           []Attachment    `json:"attachments"`
	Settings              TurnSettings    `json:"settings"`
	IncludeArchived       bool            `json:"includeArchived"`
	Decision              string          `json:"decision"`
	ThreadID              string          `json:"threadId"`
	TurnID                string          `json:"turnId"`
	LatestTurnID          string          `json:"latestTurnId"`
	UndoToken             string          `json:"undoToken"`
	Patch                 json.RawMessage `json:"patch"`
	Menu                  []MenuCommand   `json:"menu"`
}

func (a *API) watchHub() *RepoWatchHub {
	a.watcherOnce.Do(func() {
		if a.Watcher == nil {
			a.Watcher = NewRepoWatchHub()
		}
	})
	return a.Watcher
}

func (a *API) Close() {
	if a.Watcher != nil {
		a.Watcher.Close()
	}
}

func (a *API) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	route := strings.TrimPrefix(r.URL.Path, "/api/")
	if r.Method == "GET" && route == "events" {
		a.handleEventsSSE(w, r)
		return
	}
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
	switch route {
	case "events/subscription":
		client, ok := a.eventClients.Load(req.ID)
		if !ok {
			err = errors.New("Event stream is closed")
			break
		}
		if len(req.Repos) > 8 {
			err = errors.New("Too many watched repositories")
			break
		}
		subscription := client.(*eventSubscription)
		select {
		case subscription.updates <- req.Repos:
			result = true
		case <-subscription.done:
			err = errors.New("Event stream is closed")
		case <-r.Context().Done():
			err = r.Context().Err()
		}
	case "project/instructions":
		result, err = readProjectInstructions(req.Repo)
	case "project/instructions/save":
		result, err = saveProjectInstruction(req.Repo, req.Path, req.Text)
	case "project/files":
		var root string
		root, err = Root(req.Repo)
		if err == nil {
			var paths []string
			paths, err = agentListFiles(root, req.Path)
			if len(paths) > 30 {
				paths = paths[:30]
			}
			result = paths
		}
	case "project/attachment":
		result, err = projectAttachment(req.Repo, req.Path)
	case "project/open", "project/init":
		result, err = openProjectFolder(req.Repo, route == "project/init")
	case "git/state", "git/preview", "git/index", "git/index/undo", "git/commit", "git/push", "git/fetch", "git/remote", "git/edit-preview", "git/edit", "git/discard", "git/discard/undo":
		result, err = a.handleGit(r.Context(), strings.TrimPrefix(route, "git/"), req)
	case "system/open-in":
		target := strings.TrimSpace(req.Text)
		if target == "" {
			if cfg, cfgErr := a.GetSettings(); cfgErr == nil {
				target = cfg.DefaultEditor
			}
		}
		err = openInTarget(req.Repo, target)
		result = err == nil
	case "settings/get":
		result, err = a.GetSettings()
	case "settings/set":
		result, err = a.SetSettings(req.Patch)
	case "notifications/authorize":
		if a.NotifyAuthorization == nil {
			err = errors.New("Native notifications are unavailable")
		} else {
			result, err = a.NotifyAuthorization()
		}
	case "menu/sync":
		if a.SyncMenu != nil {
			a.SyncMenu(req.Menu)
		}
		result = true
	case "agent/providers", "agent/browser-sign-in", "agent/configure", "agent/check-provider", "agent/models",
		"threads/list", "thread/read", "thread/get", "thread/create", "thread/send", "thread/continue", "thread/interrupt",
		"thread/compact", "thread/rename", "thread/archive", "thread/restore", "thread/delete",
		"approval/respond", "queue/remove", "turn/undo":
		if a.Harness == nil {
			err = errors.New("Agent harness is unavailable")
			break
		}
		switch route {
		case "agent/browser-sign-in":
			result, err = a.Harness.BrowserSignIn(r.Context(), req.Provider, req.AuthMethod, a.SignIn)
		case "agent/providers":
			result, err = a.Harness.Providers()
		case "agent/configure":
			err = a.Harness.Configure(req.Agent)
			result = true
		case "agent/check-provider":
			result, err = a.Harness.CheckProvider(r.Context(), req.Agent)
		case "agent/models":
			result, err = a.Harness.Models(r.Context(), req.Agent)
		case "threads/list":
			result, err = a.Harness.ListThreads(ThreadsListRequest{
				Repo:            req.Repo,
				IncludeArchived: req.IncludeArchived,
			})
		case "thread/read":
			if db := a.Harness.DB(); db != nil {
				err = db.MarkThreadRead(req.ID, req.ReadSeq)
			}
			result = err == nil
		case "thread/get":
			result, err = a.Harness.GetThread(req.ID)
		case "thread/create":
			modelName := ""
			if req.Model != nil {
				modelName = *req.Model
			}
			result, err = a.Harness.CreateThread(ThreadCreateRequest{
				Repo:     req.Repo,
				Title:    req.Title,
				Provider: req.Provider,
				Model:    modelName,
				Isolated: req.Isolated,
				Settings: req.Settings,
			})
		case "thread/send":
			result, err = a.Harness.SendThread(ThreadSendRequest{
				Repo:        req.Repo,
				ID:          req.ID,
				Provider:    req.Provider,
				Model:       req.Model,
				Isolated:    req.Isolated,
				Prompt:      req.Prompt,
				Attachments: req.Attachments,
				Settings:    req.Settings,
			})
		case "thread/continue":
			result, err = a.Harness.ContinueThread(req.ID)
		case "thread/interrupt":
			err = a.Harness.InterruptThread(req.ID)
			result = err == nil
		case "thread/compact":
			err = a.Harness.CompactThread(req.ID)
			result = err == nil
		case "thread/rename":
			result, err = a.Harness.RenameThread(req.ID, req.Title)
		case "thread/archive":
			result, err = a.Harness.ArchiveThread(req.ID)
		case "thread/restore":
			result, err = a.Harness.RestoreThread(req.ID)
		case "thread/delete":
			err = a.Harness.DeleteThreadConfirmed(req.ID, req.ConfirmWorktreeDelete)
			result = err == nil
		case "approval/respond":
			result, err = a.Harness.RespondApproval(req.ID, req.Decision)
		case "queue/remove":
			err = a.Harness.RemoveQueueItem(req.ID)
			result = err == nil
		case "turn/undo":
			result, err = a.Harness.UndoTurn(req.ThreadID, req.TurnID, req.LatestTurnID)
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
			selected := req.Agent.Providers[0]
			if selected.Kind == "acp" {
				if a.Harness == nil {
					err = errors.New("Agent harness is unavailable")
					break
				}
				selected, err = a.Harness.savedProvider(selected.ID)
				if err != nil {
					break
				}
			}
			binary, args, err = loginCommand(selected)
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
		result, err = a.readReview("status", req.Query)
		if err == nil {
			s = result.(Snapshot)
		}
		if err == nil && req.Mode != "task" && req.Mode != "turn" {
			err = a.Store.Remember(s.Repo)
		}
		result = s
	case "history":
		result, err = RepositoryHistory(req.Repo)
	case "diff":
		result, err = a.readReview("diff", req.Query)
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
		_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}
