package api

import (
	"context"
	"crypto/sha256"
	"database/sql"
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

func directoryUnavailable(path string) bool {
	info, err := os.Stat(path)
	return err != nil || !info.IsDir()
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
		return db.WorkspaceLayoutWithKnownTabs(req.WorkspaceID, req.Layout, req.KnownTabIDs)
	case "projects/revision":
		version, paths, err := db.CatalogPaths()
		if err != nil {
			return nil, err
		}
		missing := sha256.New()
		for _, path := range paths {
			if directoryUnavailable(path) {
				fmt.Fprintf(missing, "%s\x00", path)
			}
			writeWorktreeStamp(missing, path)
		}
		return fmt.Sprintf("%d-%x", version, missing.Sum(nil)), nil
	case "projects/list":
		projects, err := db.Projects()
		if req.Action == "snapshot" {
			if req.WorkspaceID != "" {
				if focused, e := db.Workspace(req.WorkspaceID); e == nil {
					for i, p := range projects {
						if p.ID == focused.ProjectID {
							projects[i].PathUnavailable = directoryUnavailable(p.Path)
							break
						}
					}
				}
			}
			return projects, err
		}
		if err == nil {
			for i := range projects {
				projects[i].PathUnavailable = directoryUnavailable(projects[i].Path)
			}
			a.enrichProjectIcons(projects, false)
		}
		return projects, err
	case "workspace/hide":
		err := h.hideWorkspaces(h.ctx, req.IDs)
		return err == nil, err
	case "project/worktrees":
		return h.foundWorktreesRoute(h.ctx, req)
	case "project/locate":
		return h.locateProject(req.ID, req.Path)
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
		p.SpaceID = req.SpaceID
		p.Icon = detectLocalProjectIcon(path)
		if err := db.AddProject(p); err != nil {
			return nil, err
		}
		added, err := db.ProjectAtPath(p.Path)
		if err == nil {
			added, err = a.placeProject(added)
		}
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
		defer a.lockSettings()()
		return db.UpdateProject(req.ID, func(p *model.Project) error {
			return applyCatalogPatch(req.Patch, p, "displayName", "icon", "badgeColor", "sortOrder", "projectGroupId", "projectGroupName", "spaceId", "comparisonBaseRef", "worktreeBaseRef", "worktreeBasePath", "sharedPaths", "branchPrefix", "setupRunPolicy", "localSetup", "localArchive", "commandSourcePolicy", "setupAgentStartupPolicy", "agentTrust", "sparsePresets", "keepLocalMainUpToDate")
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
		rows, err := db.Workspaces(p.ID)
		if err != nil {
			return nil, err
		}
		if err = db.RemoveProject(req.ID); err != nil {
			return nil, err
		}
		for _, w := range rows {
			if cancel, ok := h.creationCancels.Load(w.ID); ok {
				cancel.(context.CancelFunc)()
			}
		}
		return true, nil
	case "workspaces/list":
		if req.Action == "snapshot" {
			rows, err := db.Workspaces(req.ProjectID)
			for i, w := range rows {
				if w.ID == req.WorkspaceID {
					rows[i].PathUnavailable = directoryUnavailable(w.Path)
				}
			}
			return rows, err
		}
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
	return gitCatalogContext(context.Background(), path)
}
func gitCatalogContext(ctx context.Context, path string) (map[string]catalogCheckout, error) {
	raw, err := gitWithContext(ctx, 15*time.Second, path, "worktree", "list", "--porcelain", "-z")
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
				path = filepath.FromSlash(value)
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

func (a *API) refreshCatalog(ctx context.Context, focused string) error {
	h := a.Harness
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stop := context.AfterFunc(h.ctx, cancel)
	defer stop()
	projects, err := h.db.Projects()
	if err != nil {
		return err
	}
	if w, e := h.db.Workspace(focused); e == nil {
		for i, p := range projects {
			if p.ID == w.ProjectID {
				projects[0], projects[i] = projects[i], projects[0]
				break
			}
		}
	}
	for _, p := range projects {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if _, err = h.scanWorkspacesContext(ctx, p.ID, ""); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}
	a.enrichProjectIcons(projects, false)
	return nil
}

func (h *Harness) workspaceList(project string) ([]model.Workspace, error) {
	return h.scanWorkspaces(project, "")
}
func (h *Harness) scanWorkspaces(project, path string) ([]model.Workspace, error) {
	return h.scanWorkspacesContext(h.ctx, project, path)
}

func (h *Harness) scanWorkspacesContext(ctx context.Context, project, path string) ([]model.Workspace, error) {
	h.catalogMu.Lock()
	defer h.catalogMu.Unlock()
	ws, err := h.db.Workspaces(project)
	if err != nil {
		return nil, err
	}
	catalogs := map[string]map[string]catalogCheckout{}
	unavailable := map[string]bool{}
	for i, w := range ws {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if w.SetupState == "creating" || w.IsArchived || (path != "" && w.Path != path) {
			continue
		}
		catalog, loaded := catalogs[w.ProjectID]
		if !loaded {
			p, err := h.db.Project(w.ProjectID)
			if err != nil {
				return nil, err
			}
			missing := directoryUnavailable(p.Path)
			unavailable[p.ID] = missing
			if p.PathUnavailable != missing {
				if _, err := h.db.UpdateProject(p.ID, func(row *model.Project) error {
					row.PathUnavailable = missing
					return nil
				}); err != nil {
					return nil, err
				}
			}
			if !missing && p.Kind != "folder" {
				catalog, _ = gitCatalogContext(ctx, p.Path)
			}
			if path == "" && catalog != nil {
				if err := h.syncFoundWorktrees(p.ID, catalog); err != nil {
					return nil, err
				}
			}
			for checkout, entry := range catalog {
				if entry.primary && entry.branch != "" && checkout == p.Path && p.LocalCheckout != nil {
					if _, err := h.db.UpdateProject(p.ID, func(row *model.Project) error { row.LocalCheckout = nil; return nil }); err != nil {
						return nil, err
					}
				}
			}
			catalogs[w.ProjectID] = catalog
		}
		missing := unavailable[w.ProjectID] || (!w.IsMain && directoryUnavailable(w.Path))
		if catalog == nil {
			if w.PathUnavailable != missing {
				ws[i], err = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error {
					row.PathUnavailable = missing
					return nil
				})
				if err != nil {
					return nil, err
				}
			}
			continue
		}
		c, found := catalog[w.Path]
		prunable := !found || c.prunable
		if !found {
			c.head = w.Head
			c.branch = w.Branch
		}
		added, deleted := w.Added, w.Deleted
		if !prunable && !missing && c.head != "" && strings.Trim(c.head, "0") != "" {
			key := numstatKey{head: c.head, base: w.BaseRef}
			index, err := gitWithContext(ctx, 15*time.Second, w.Path, "rev-parse", "--path-format=absolute", "--git-path", "index")
			if err == nil {
				if info, e := os.Stat(strings.TrimSpace(index)); e == nil {
					key.index = info.ModTime()
				}
			}
			if cached, ok := h.numstatKeys[w.ID]; path != "" || !ok || cached != key {
				if a, d, e := workspaceNumstat(ctx, w); e == nil {
					added, deleted = a, d
					h.numstatKeys[w.ID] = key
				}
			}
		}
		if w.PathUnavailable == missing && w.Head == c.head && w.Branch == c.branch && w.Prunable == prunable && w.Added == added && w.Deleted == deleted {
			continue
		}
		ws[i], err = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error {
			row.PathUnavailable = missing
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
func workspaceNumstat(ctx context.Context, w model.Workspace) (int, int, error) {
	path := w.Path
	ref := w.BaseRef
	if ref == "" {
		ref = "HEAD"
	}
	base, err := gitWithContext(ctx, 15*time.Second, path, "merge-base", "--", ref, "HEAD")
	if err != nil {
		return 0, 0, err
	}
	raw, err := gitWithContext(ctx, 15*time.Second, path, "diff", "--no-ext-diff", "--numstat", strings.TrimSpace(base), "--")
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
