package api

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/stormhop/hunklo/apps/desktop/internal/agentsessions"
	"github.com/stormhop/hunklo/apps/desktop/internal/model"
	"github.com/stormhop/hunklo/apps/desktop/internal/store"
)

var sessionScanners sync.Map

func sessionScanner() (*agentsessions.Scanner, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	s, _ := sessionScanners.LoadOrStore(home, agentsessions.NewScanner(home))
	return s.(*agentsessions.Scanner), nil
}

func (a *API) agentSessions(w model.Workspace, scope, query string) ([]agentsessions.Session, error) {
	scanner, err := sessionScanner()
	if err != nil {
		return nil, err
	}
	db := a.Harness.DB()
	allWorkspaces, err := db.Workspaces("")
	if err != nil {
		allWorkspaces = []model.Workspace{w}
	}
	workspaces := allWorkspaces
	rootPaths := []string{w.Path}
	if scope == "project" {
		if p, err := db.Project(w.ProjectID); err == nil {
			rootPaths = append(rootPaths, p.Path)
		}
		if list, err := db.Workspaces(w.ProjectID); err == nil {
			workspaces = list
			for _, x := range list {
				rootPaths = append(rootPaths, x.Path)
			}
		}
	}
	type sessionPath struct {
		id   string
		path string
	}
	workspacePaths := make([]sessionPath, 0, len(workspaces))
	workspaceByID := make(map[string]model.Workspace, len(allWorkspaces))
	for _, candidate := range allWorkspaces {
		workspaceByID[candidate.ID] = candidate
	}
	for _, candidate := range workspaces {
		workspacePaths = append(workspacePaths, sessionPath{id: candidate.ID, path: agentsessions.CanonicalPath(candidate.Path)})
	}
	canonicalRoots := make([]string, 0, len(rootPaths))
	for _, root := range rootPaths {
		canonicalRoots = append(canonicalRoots, agentsessions.CanonicalPath(root))
	}
	gitRootCache := map[string]string{}
	sessions := scanner.Search(query)
	ids := make([]string, len(sessions))
	for i, session := range sessions {
		ids[i] = session.ID
	}
	locations, err := db.ThreadLocationsByRemote(ids)
	if err != nil {
		return nil, err
	}
	out := make([]agentsessions.Session, 0, len(sessions))
	for _, s := range sessions {
		cwd := agentsessions.CanonicalPath(s.Cwd)
		gitRoot := sessionGitRoot(cwd, gitRootCache)
		if location, ok := locations[s.ID]; ok {
			s.ChatID = location.ID
			s.WorkspaceID = location.WorkspaceID
		}
		if s.WorkspaceID == "" {
			matchedPath := ""
			for _, candidate := range workspacePaths {
				workspace := workspaceByID[candidate.id]
				matches := pathWithin(cwd, candidate.path)
				if gitRoot != "" {
					matches = workspace.Kind != "folder" && gitRoot == candidate.path
				}
				if matches && len(candidate.path) > len(matchedPath) {
					s.WorkspaceID = candidate.id
					matchedPath = candidate.path
				}
			}
		}
		if s.WorkspaceID != "" && scope == "workspace" && s.WorkspaceID != w.ID {
			continue
		}
		if s.WorkspaceID != "" && scope == "project" && workspaceByID[s.WorkspaceID].ProjectID != w.ProjectID {
			continue
		}
		if s.WorkspaceID == "" && scope != "all" {
			inside := false
			for _, root := range canonicalRoots {
				matches := pathWithin(cwd, root)
				if gitRoot != "" {
					matches = gitRoot == root
				}
				if matches {
					inside = true
					break
				}
			}
			if !inside {
				continue
			}
		}
		out = append(out, s)
	}
	return out, nil
}

func pathWithin(path, root string) bool {
	if path == "" || root == "" {
		return false
	}
	return path == root || strings.HasPrefix(path, root+string(filepath.Separator))
}

func sessionGitRoot(path string, cache map[string]string) string {
	if path == "" {
		return ""
	}
	dir := filepath.Clean(path)
	visited := []string{}
	root := ""
	for {
		if cached, ok := cache[dir]; ok {
			root = cached
			break
		}
		visited = append(visited, dir)
		if _, err := os.Stat(filepath.Join(dir, ".git")); err == nil {
			root = dir
			break
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	for _, current := range visited {
		cache[current] = root
	}
	return root
}

func (a *API) importAgentSession(w model.Workspace, path string) (ThreadSnapshot, error) {
	scanner, err := sessionScanner()
	if err != nil {
		return ThreadSnapshot{}, err
	}
	sess, exchanges, ok := scanner.Load(path)
	if !ok {
		return ThreadSnapshot{}, errors.New("Session transcript is unavailable")
	}
	a.agentSessionImport.Lock()
	defer a.agentSessionImport.Unlock()
	h := a.Harness
	db := h.DB()
	existing, err := db.ThreadsByRemote([]string{sess.ID})
	if err != nil {
		return ThreadSnapshot{}, err
	}
	if existing[sess.ID] != "" {
		return h.GetThread(existing[sess.ID])
	}
	h.mu.Lock()
	p, found := h.findProviderLocked(sess.Agent)
	h.mu.Unlock()
	if !found || p.Kind != sess.Agent {
		return ThreadSnapshot{}, errors.New("Add " + map[string]string{"codex": "Codex", "claude": "Claude Code"}[sess.Agent] + " in Settings → Agents to open this session")
	}
	title := sess.Title
	if title == "" {
		title = "Imported chat"
	}
	turns := make([]store.ImportedTurn, 0, len(exchanges))
	for _, e := range exchanges {
		ids := [3]string{}
		for i := range ids {
			if ids[i], err = newID(); err != nil {
				return ThreadSnapshot{}, err
			}
		}
		turns = append(turns, store.ImportedTurn{ID: ids[0], PromptID: ids[1], AnswerID: ids[2], Prompt: e.Prompt, Answer: e.Answer, Started: e.Started, Ended: e.Ended})
	}
	history := store.ChatImport{RemoteID: sess.ID, CreatedAt: sess.CreatedAt, UpdatedAt: sess.UpdatedAt, Turns: turns}
	chat, err := h.createThread(ThreadCreateRequest{WorkspaceID: w.ID, Provider: p.ID, Title: title, Model: sess.Model}, &history)
	if err != nil {
		return ThreadSnapshot{}, err
	}
	return h.GetThread(chat.ID)
}
