package api

import (
	"context"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/agentsessions"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

var sessionScanners sync.Map

func (a *API) sessionScanner() (*agentsessions.Scanner, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	var codexDir, claudeDir, antigravityDir, accountsDir string
	if a != nil && a.Harness != nil {
		a.Harness.mu.Lock()
		for _, p := range a.Harness.providers {
			if p.Kind == "codex" && p.ImportDir != "" {
				codexDir = p.ImportDir
			} else if p.Kind == "claude" && p.ImportDir != "" {
				claudeDir = p.ImportDir
			} else if (p.ID == "antigravity" || strings.EqualFold(p.Name, "antigravity")) && p.ImportDir != "" {
				antigravityDir = p.ImportDir
			}
		}
		a.Harness.mu.Unlock()
		if a.Harness.store != nil {
			accountsDir = a.Harness.store.Dir
		}
	}
	key := home + "\x00" + codexDir + "\x00" + claudeDir + "\x00" + antigravityDir + "\x00" + accountsDir
	scanner := agentsessions.NewScanner(home)
	scanner.CodexDir = codexDir
	scanner.ClaudeDir = claudeDir
	scanner.AntigravityDir = antigravityDir
	scanner.AccountsDir = accountsDir
	s, _ := sessionScanners.LoadOrStore(key, scanner)
	return s.(*agentsessions.Scanner), nil
}

func (a *API) WarmSessions(ctx context.Context) {
	go func() {
		select {
		case <-ctx.Done():
			return
		case <-time.After(3 * time.Second):
		}
		if scanner, err := a.sessionScanner(); err == nil {
			scanner.SearchContext(ctx, "")
			a.recoverAgentUsage(ctx, scanner)
		}
	}()
}

func (a *API) recoverAgentUsage(ctx context.Context, scanner *agentsessions.Scanner) {
	if a.Harness == nil || a.Harness.db == nil {
		return
	}
	db := a.Harness.db
	agents, err := db.AgentsWithoutUsage(ctx)
	if err != nil || len(agents) == 0 {
		return
	}
	found := scanner.AgentUsage(ctx, slices.Collect(maps.Keys(agents)))
	if ctx.Err() != nil {
		return
	}
	for agent, thread := range agents {
		usage := found[agent]
		if len(usage) == 0 {
			usage = []model.AgentUsage{{AgentID: agent}}
		}
		for _, turn := range usage {
			if db.RecordAgentUsage(thread, turn) != nil {
				return
			}
		}
	}
}

func (a *API) agentSessions(ctx context.Context, w model.Workspace, scope, query string) ([]agentsessions.Session, error) {
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	scanner, err := a.sessionScanner()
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
	var taskScope map[string]bool
	if scope == "task" {
		if taskScope, err = db.TaskScope(w.ID); err != nil {
			return nil, err
		}
		for _, x := range allWorkspaces {
			if taskScope[x.ID] {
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
	canonicalDirs := map[string]string{}
	sessions := scanner.SearchContext(ctx, query)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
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
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		cwd, known := canonicalDirs[s.Cwd]
		if !known {
			cwd = agentsessions.CanonicalPath(s.Cwd)
			canonicalDirs[s.Cwd] = cwd
		}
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
		if s.WorkspaceID != "" && scope == "task" && !taskScope[s.WorkspaceID] {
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
	relative, err := filepath.Rel(root, path)
	return err == nil && filepath.IsLocal(relative)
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

func (a *API) importAgentSession(w model.Workspace, path string, importIntoCurrent bool) (ThreadSnapshot, error) {
	scanner, err := a.sessionScanner()
	if err != nil {
		return ThreadSnapshot{}, err
	}
	a.agentSessionImport.Lock()
	defer a.agentSessionImport.Unlock()
	sess, exchanges, ok := scanner.Load(path)
	if !ok {
		return ThreadSnapshot{}, errors.New("Session transcript is unavailable")
	}
	h := a.Harness
	db := h.DB()
	existing, err := db.ThreadsByRemote([]string{sess.ID})
	if err != nil {
		return ThreadSnapshot{}, err
	}
	if existing[sess.ID] != "" {
		return h.GetThread(existing[sess.ID])
	}
	if !importIntoCurrent {
		cwd := agentsessions.CanonicalPath(sess.Cwd)
		root := agentsessions.CanonicalPath(w.Path)
		gitRoot := sessionGitRoot(cwd, map[string]string{})
		if !pathWithin(cwd, root) || (gitRoot != "" && gitRoot != root) {
			return ThreadSnapshot{}, errors.New("Open the session in its original workspace")
		}
	}
	h.mu.Lock()
	p, found := h.findProviderLocked(sess.Agent)
	h.mu.Unlock()
	if !found || (p.Kind != sess.Agent && !(sess.Agent == "antigravity" && p.Kind == "acp")) {
		return ThreadSnapshot{}, errors.New("Add " + map[string]string{"codex": "Codex", "claude": "Claude Code", "antigravity": "Antigravity"}[sess.Agent] + " in Settings → Agents to open this session")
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
