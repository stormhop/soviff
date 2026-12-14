package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

func applyCatalogPatch(raw json.RawMessage, target any, allowed ...string) error {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return err
	}
	if fields == nil {
		return errors.New("Expected a patch object")
	}
	for field := range fields {
		if !slices.Contains(allowed, field) {
			return fmt.Errorf("Unknown patch field %q", field)
		}
	}
	p, project := target.(*model.Project)
	if project && fields["icon"] != nil {
		p.Icon = nil
	}
	if project && fields["sparsePresets"] != nil {
		p.SparsePresets = nil
	}
	if w, ok := target.(*model.Workspace); ok && fields["linkedItems"] != nil {
		w.LinkedItems = nil
	}
	if err := json.Unmarshal(raw, target); err != nil {
		return err
	}
	if project {
		return validateProjectSettings(p, fields)
	}
	return nil
}

func (a *API) workspaceRoute(route string, req Request) (any, error) {
	h := a.Harness
	if h == nil || h.db == nil {
		return nil, errors.New("Workspace store is unavailable")
	}
	db := h.db
	switch route {
	case "workspace/agent-trust":
		err := h.trustAgentFolder(req)
		return err == nil, err
	case "workspace/tabs/list":
		return db.PaletteTabs()
	case "workspace/layout/get":
		return db.WorkspaceLayout(req.WorkspaceID, nil)
	case "workspace/layout/set":
		if len(req.Layout) == 0 || req.Layout[0] != '{' {
			return nil, errors.New("Expected layout object")
		}
		return db.WorkspaceLayout(req.WorkspaceID, req.Layout)
	case "projects/list":
		projects, err := db.Projects()
		if err == nil {
			a.enrichProjectIcons(projects, false)
		}
		return projects, err
	case "projects/reorder":
		err := db.ReorderProjects(req.IDs)
		return err == nil, err
	case "project/add":
		if req.Path == "" {
			return nil, errors.New("Choose a project directory")
		}
		path, err := filepath.Abs(req.Path)
		if err != nil {
			return nil, err
		}
		path, err = filepath.EvalSymlinks(path)
		if err != nil {
			return nil, err
		}
		info, err := os.Stat(path)
		if err != nil {
			return nil, err
		}
		if !info.IsDir() {
			return nil, errors.New("Choose a project directory")
		}
		kind := "folder"
		if root, err := Root(path); err == nil {
			kind = "git"
			path = root
		}
		p := workspaces.Project(path, kind, time.Now().UTC())
		p.AgentTrust = "trusted"
		p.Icon = detectLocalProjectIcon(path)
		if err := db.AddProject(p); err != nil {
			return nil, err
		}
		added, err := db.Project(p.ID)
		if err == nil && added.Kind == "git" {
			a.enrichProjectIcons([]model.Project{added}, true)
		}
		return added, err
	case "project/defaults":
		p, err := db.Project(req.ID)
		if err != nil {
			return nil, err
		}
		defaults := workspaces.Project(p.Path, p.Kind, p.AddedAt)
		return map[string]string{"displayName": defaults.DisplayName, "badgeColor": defaults.BadgeColor}, nil
	case "project/update":
		return db.UpdateProject(req.ID, func(p *model.Project) error {
			return applyCatalogPatch(req.Patch, p, "displayName", "icon", "badgeColor", "sortOrder", "projectGroupId", "projectGroupName", "comparisonBaseRef", "worktreeBaseRef", "worktreeBasePath", "sharedPaths", "branchPrefix", "setupRunPolicy", "localSetup", "localArchive", "commandSourcePolicy", "setupAgentStartupPolicy", "agentTrust", "sparsePresets", "keepLocalMainUpToDate")
		})
	case "project/remove":
		h.mu.Lock()
		defer h.mu.Unlock()
		p, err := db.Project(req.ID)
		if err != nil {
			return nil, err
		}
		threads, err := db.ListThreads(p.Path, true)
		if err != nil {
			return nil, err
		}
		for _, t := range threads.Threads {
			if _, ok := h.active[t.ID]; ok {
				return nil, errors.New("Stop active chats before removing the project")
			}
		}
		for _, t := range threads.Threads {
			h.pool.Evict(t.ID)
		}
		return true, db.RemoveProject(req.ID)
	case "workspaces/list":
		return h.workspaceList(req.ProjectID)
	case "workspace/set-parent":
		h.removalMu.Lock()
		defer h.removalMu.Unlock()
		return db.SetWorkspaceParent(req.ID, req.ParentID)
	case "workspace/detach-parent":
		return db.SetWorkspaceParent(req.ID, "")
	case "workspace/update":
		return db.UpdateWorkspace(req.ID, func(w *model.Workspace) error {
			return applyCatalogPatch(req.Patch, w, "displayName", "comment", "workspaceStatus", "isPinned", "isMuted", "isUnread", "manualOrder", "linkedItems", "comparisonBaseRef")
		})
	default:
		if len(req.IDs) == 0 {
			return nil, errors.New("Workspace ids are required")
		}
		for _, id := range req.IDs {
			if err := h.workspaceLifecycle(id, route); err != nil {
				return nil, err
			}
		}
		return true, nil
	}
}

func (h *Harness) workspaceLifecycle(id, route string) error {
	if route == "workspace/archive" {
		_, err := h.removalRoute(route, Request{IDs: []string{id}})
		return err
	}
	var detached []provider.Session
	defer func() {
		for _, session := range detached {
			_ = session.Close()
		}
	}()
	h.mu.Lock()
	defer h.mu.Unlock()
	w, err := h.db.Workspace(id)
	if err != nil {
		return err
	}
	p, err := h.db.Project(w.ProjectID)
	if err != nil {
		return err
	}
	threads, err := h.db.ListThreads(p.Path, true)
	if err != nil {
		return err
	}
	_, err = h.db.UpdateWorkspace(id, func(row *model.Workspace) error {
		row.IsSleeping = route == "workspace/sleep"
		return nil
	})
	if err != nil {
		return err
	}
	if route != "workspace/wake" {
		for _, t := range threads.Threads {
			if t.WorkspaceID == id {
				if cancel := h.active[t.ID]; cancel != nil {
					cancel()
				}
				if session := h.pool.Detach(t.ID); session != nil {
					detached = append(detached, session)
				}
			}
		}
	}
	return nil
}

type catalogCheckout struct {
	primary, bare bool
	branch, head  string
	prunable      bool
}

func gitCatalog(path string) (map[string]catalogCheckout, error) {
	raw, err := git(path, "worktree", "list", "--porcelain", "-z")
	if err != nil {
		return nil, err
	}
	catalog := map[string]catalogCheckout{}
	for index, record := range strings.Split(raw, "\x00\x00") {
		var path string
		c := catalogCheckout{primary: index == 0}
		for _, field := range strings.Split(record, "\x00") {
			key, value, _ := strings.Cut(field, " ")
			switch key {
			case "worktree":
				path = value
			case "branch":
				c.branch = strings.TrimPrefix(value, "refs/heads/")
			case "HEAD":
				c.head = value
			case "bare":
				c.bare = true
			case "prunable":
				c.prunable = true
			}
		}
		if path != "" {
			catalog[path] = c
		}
	}
	return catalog, nil
}

func (h *Harness) workspaceList(project string) ([]model.Workspace, error) {
	return h.scanWorkspaces(project, "")
}
func (h *Harness) scanWorkspaces(project, path string) ([]model.Workspace, error) {
	h.catalogMu.Lock()
	defer h.catalogMu.Unlock()
	ws, err := h.db.Workspaces(project)
	if err != nil {
		return nil, err
	}
	catalogs := map[string]map[string]catalogCheckout{}
	for i, w := range ws {
		if w.SetupState == "creating" || w.IsArchived || w.Kind == "folder" || (path != "" && w.Path != path) {
			continue
		}
		catalog, loaded := catalogs[w.ProjectID]
		if !loaded {
			p, err := h.db.Project(w.ProjectID)
			if err != nil {
				return nil, err
			}
			catalog, err = gitCatalog(p.Path)
			if err != nil {
				if _, statErr := os.Stat(p.Path); !os.IsNotExist(statErr) {
					continue
				}
				catalog = map[string]catalogCheckout{}
			}
			catalogs[w.ProjectID] = catalog
		}
		c, found := catalog[w.Path]
		prunable := !found || c.prunable
		if !found {
			c.head = w.Head
			c.branch = w.Branch
		}
		added, deleted := w.Added, w.Deleted
		if !prunable {
			key := numstatKey{head: c.head, base: w.BaseRef}
			index, err := git(w.Path, "rev-parse", "--path-format=absolute", "--git-path", "index")
			if err == nil {
				if info, e := os.Stat(strings.TrimSpace(index)); e == nil {
					key.index = info.ModTime()
				}
			}
			if cached, ok := h.numstatKeys[w.ID]; path != "" || !ok || cached != key {
				if a, d, e := workspaceNumstat(w); e == nil {
					added, deleted = a, d
					h.numstatKeys[w.ID] = key
				}
			}
		}
		if w.Head == c.head && w.Branch == c.branch && w.Prunable == prunable && w.Added == added && w.Deleted == deleted {
			continue
		}
		ws[i], err = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error {
			row.Head = c.head
			row.Branch = c.branch
			row.Prunable = prunable
			row.Added = added
			row.Deleted = deleted
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return ws, nil
}

type numstatKey struct {
	head, base string
	index      time.Time
}

func (h *Harness) refreshNumstat(path string) {
	w, err := h.db.WorkspaceAtPath(path)
	if err != nil {
		return
	}
	_, _ = h.scanWorkspaces(w.ProjectID, path)
}
func workspaceNumstat(w model.Workspace) (int, int, error) {
	path := w.Path
	ref := w.BaseRef
	if ref == "" {
		ref = "HEAD"
	}
	base, err := git(path, "merge-base", "--", ref, "HEAD")
	if err != nil {
		return 0, 0, err
	}
	raw, err := git(path, "diff", "--no-ext-diff", "--numstat", strings.TrimSpace(base), "--")
	if err != nil {
		return 0, 0, err
	}
	added, deleted := 0, 0
	for _, line := range strings.Split(raw, "\n") {
		fields := strings.SplitN(line, "\t", 3)
		if len(fields) == 3 {
			a, _ := strconv.Atoi(fields[0])
			d, _ := strconv.Atoi(fields[1])
			added += a
			deleted += d
		}
	}
	return added, deleted, nil
}
