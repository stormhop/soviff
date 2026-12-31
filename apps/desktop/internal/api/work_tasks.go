package api

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

const taskQueueReason = "task"

type taskMember struct {
	ProjectID   string `json:"projectId"`
	WorkspaceID string `json:"workspaceId"`
	BaseRef     string `json:"baseRef"`
	BranchName  string `json:"branchName"`
}

type taskPlanMember struct {
	ProjectID string `json:"projectId"`
	Base      string `json:"base"`
	Branch    string `json:"branch"`
	Error     string `json:"error,omitempty"`
}

type taskPlan struct {
	Branch  string           `json:"branch"`
	Folder  string           `json:"folder"`
	Members []taskPlanMember `json:"members"`
}

type taskCreated struct {
	Project     model.Project `json:"project"`
	WorkspaceID string        `json:"workspaceId"`
	Thread      Thread        `json:"thread"`
	Members     []string      `json:"members"`
	Queued      bool          `json:"queued"`
}

type plannedMember struct {
	project   model.Project
	workspace model.Workspace
	attached  bool

	requestedBase   string
	requestedBranch string
	base            string
	baseName        string
	branch          string
	problem         error
}

func (h *Harness) taskOf(path string) string {
	if id, ok := h.taskFolders.Load(filepath.Clean(path)); ok {
		return id.(string)
	}
	return ""
}

func (h *Harness) loadTasks() {
	removed, err := h.db.PurgeHiddenTasks()
	if err == nil && len(removed) > 0 {
		for _, p := range removed {
			removeTaskFolder(p)
		}
		h.forgetProjectRules(removed)
	}
	projects, err := h.db.Projects()
	if err != nil {
		return
	}
	for _, p := range projects {
		if p.Task != nil {
			h.taskFolders.Store(filepath.Clean(p.Path), p.ID)
		}
	}
}

func (h *Harness) forgetProjectRules(projects []model.Project) {
	paths := map[string]bool{}
	for _, p := range projects {
		paths[p.Path] = true
	}
	h.settingsMu.Lock()
	defer h.settingsMu.Unlock()
	settings := h.appSettingsLocked()
	kept := slices.DeleteFunc(slices.Clone(settings.Permissions.Rules), func(rule model.PermissionRule) bool {
		return rule.Scope == "project" && paths[rule.Project]
	})
	if len(kept) == len(settings.Permissions.Rules) {
		return
	}
	settings.Permissions.Rules = kept
	_ = h.saveAppSettings(settings)
}

func removeTaskFolder(p model.Project) {
	if p.Task == nil || !p.Task.OwnsFolder {
		return
	}
	entries, err := os.ReadDir(p.Path)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.Type()&os.ModeSymlink != 0 {
			_ = os.Remove(filepath.Join(p.Path, entry.Name()))
		}
	}
	_ = os.Remove(p.Path)
}

func (h *Harness) task(id string) (model.Project, error) {
	p, err := h.db.Project(id)
	if err != nil || p.Task == nil {
		return model.Project{}, errors.New("The task is no longer available")
	}
	return p, nil
}

func (h *Harness) taskWorkspace(p model.Project) (model.Workspace, error) {
	rows, err := h.db.Workspaces(p.ID)
	if err != nil {
		return model.Workspace{}, err
	}
	for _, w := range rows {
		if w.IsMain {
			return w, nil
		}
	}
	return model.Workspace{}, errors.New("The task is no longer available")
}

func taskCheckoutUsable(w model.Workspace) bool {
	return w.Head != "" && w.SetupState != "creating" && !w.IsArchived && w.ArchivedCheckout == nil && !w.Prunable && !w.PathUnavailable && !directoryUnavailable(w.Path)
}

func (h *Harness) taskCheckouts(folder string) []model.Workspace {
	id := h.taskOf(folder)
	if id == "" {
		return nil
	}
	rows, err := h.db.TaskWorkspaces(id)
	if err != nil {
		return nil
	}
	return slices.DeleteFunc(rows, func(w model.Workspace) bool { return !taskCheckoutUsable(w) })
}

func (h *Harness) checkTaskReady(folder string) error {
	id := h.taskOf(folder)
	if id == "" {
		return nil
	}
	rows, err := h.db.TaskWorkspaces(id)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return errors.New("Add a repository to this task first")
	}
	for _, w := range rows {
		if w.SetupState == "creating" {
			return errors.New("Wait until the worktrees of this task are ready")
		}
		if !taskCheckoutUsable(w) {
			return errors.New("A repository of this task is unavailable. Fix it or remove it from the task")
		}
	}
	return nil
}

func (h *Harness) taskFolder(name string) (string, error) {
	slug := taskBranchSlug(name)
	if slug == "" {
		slug = "task"
	}
	root, err := worktreeDirectory(h.currentAppSettings().WorkspaceDirectory)
	if err != nil {
		return "", err
	}
	if root == "" {
		root = filepath.Join(h.store.Dir, "tasks")
	}
	if root, err = resolveProspectivePath(root); err != nil {
		return "", err
	}
	for i := 1; i < 1000; i++ {
		path := filepath.Join(root, slug)
		if i > 1 {
			path = fmt.Sprintf("%s-%d", path, i)
		}
		if _, err := os.Lstat(path); err == nil {
			continue
		} else if !os.IsNotExist(err) {
			return "", err
		}
		known, err := h.db.ProjectPathKnown(path)
		if err != nil {
			return "", err
		}
		if !known {
			return path, nil
		}
	}
	return "", errors.New("Could not create a folder for the task")
}

func (h *Harness) taskProjects(members []taskMember, current []model.Workspace, spaceID string) ([]plannedMember, error) {
	planned := make([]plannedMember, 0, len(members))
	seen := map[string]bool{}
	for _, w := range current {
		seen[w.ProjectID] = true
	}
	for _, member := range members {
		item := plannedMember{}
		if member.WorkspaceID != "" {
			w, err := h.availableWorkspace(member.WorkspaceID)
			if err != nil {
				return nil, err
			}
			if w.IsMain || w.Kind != "worktree" || w.Head == "" {
				return nil, errors.New("Choose a worktree or let the task create a new one")
			}
			if w.TaskID != "" {
				if _, err := h.task(w.TaskID); err == nil {
					return nil, fmt.Errorf("%s: already belongs to another task", w.DisplayName)
				}
			}
			item.workspace, item.attached = w, true
			member.ProjectID = w.ProjectID
		}
		p, err := h.db.Project(member.ProjectID)
		if err != nil {
			return nil, errors.New("The project is no longer in Soviff")
		}
		if p.Kind != "git" || p.Task != nil {
			return nil, errors.New("Select a Git project")
		}
		if directoryUnavailable(p.Path) {
			return nil, fmt.Errorf("%s: folder unavailable", p.DisplayName)
		}
		if spaceID != "" && p.SpaceID != "" && p.SpaceID != spaceID {
			return nil, fmt.Errorf("%s: belongs to another space", p.DisplayName)
		}
		if seen[p.ID] {
			return nil, fmt.Errorf("%s: is already in this task", p.DisplayName)
		}
		seen[p.ID] = true
		item.project = p
		item.requestedBase = strings.TrimSpace(member.BaseRef)
		item.requestedBranch = member.BranchName
		planned = append(planned, item)
	}
	return planned, nil
}

func (h *Harness) planTaskMembers(planned []plannedMember, taskID, name, folder string, issue *model.LinkedIssue) error {
	names := map[string]bool{}
	for i := range planned {
		item := &planned[i]
		if item.attached {
			continue
		}
		base := filepath.Base(item.project.Path)
		label := base
		for n := 2; names[label]; n++ {
			label = fmt.Sprintf("%s-%d", base, n)
		}
		names[label] = true
		request := Request{Name: name, BranchName: item.branch, BaseRef: item.base, taskFolder: folder, taskLabel: label}
		w, err := h.planWorkspace(item.project, request)
		if err != nil {
			return fmt.Errorf("%s: %w", item.project.DisplayName, err)
		}
		w.TaskID = taskID
		w.CreationSource = "task"
		w.BranchNameIsUserChosen = true
		if issue != nil {
			w.LinkedItems = []model.WorkspaceAttachment{{Provider: "jira", Type: "issue", Identifier: issue.Key, Title: issue.Title, URL: issue.URL}}
		}
		item.workspace = w
	}
	return nil
}

func linkTaskCheckout(folder string, w model.Workspace, project model.Project) {
	if pathWithin(w.Path, folder) {
		return
	}
	base := filepath.Base(project.Path)
	for i := 1; i < 100; i++ {
		name := base
		if i > 1 {
			name = fmt.Sprintf("%s-%d", base, i)
		}
		link := filepath.Join(folder, name)
		if target, err := os.Readlink(link); err == nil && target == w.Path {
			return
		}
		if _, err := os.Lstat(link); os.IsNotExist(err) {
			_ = os.Symlink(w.Path, link)
			return
		}
	}
}

func unlinkTaskCheckout(folder, path string) {
	entries, err := os.ReadDir(folder)
	if err != nil {
		return
	}
	for _, entry := range entries {
		link := filepath.Join(folder, entry.Name())
		if target, err := os.Readlink(link); err == nil && target == path {
			_ = os.Remove(link)
		}
	}
}

func (h *Harness) joinTask(p model.Project, planned []plannedMember) ([]string, error) {
	ids := []string{}
	for _, item := range planned {
		if item.attached {
			if _, err := h.db.UpdateWorkspace(item.workspace.ID, func(row *model.Workspace) error {
				row.TaskID, row.TaskReady = p.ID, true
				return nil
			}); err != nil {
				return ids, err
			}
			linkTaskCheckout(p.Path, item.workspace, item.project)
		} else if err := h.launchPreparation(item.project, item.workspace, false); err != nil {
			return ids, err
		}
		ids = append(ids, item.workspace.ID)
	}
	return ids, nil
}

func taskName(req Request) string {
	name := strings.Join(strings.Fields(req.Name), " ")
	if name == "" && req.Issue != nil {
		name = strings.TrimSpace(req.Issue.Title)
	}
	if name == "" {
		name = model.ChatTitle(req.Prompt)
	}
	if branch := strings.TrimSpace(req.BranchName); name == "" && branch != "" && !strings.HasSuffix(branch, "/") {
		name = path.Base(branch)
	}
	if runes := []rune(name); len(runes) > 120 {
		name = strings.TrimSpace(string(runes[:119])) + "…"
	}
	return name
}

func (h *Harness) previewTask(req Request) (taskPlan, error) {
	if req.ID == "" {
		plan, _, err := h.planTask(req)
		return plan, err
	}
	p, err := h.task(req.ID)
	if err != nil {
		return taskPlan{}, err
	}
	planned, err := h.planAddedMembers(p, req)
	return describeTaskPlan(planned, p.Task.Branch, p.Path), err
}

func describeTaskPlan(planned []plannedMember, branch, folder string) taskPlan {
	plan := taskPlan{Branch: branch, Folder: folder, Members: []taskPlanMember{}}
	for _, item := range planned {
		row := taskPlanMember{ProjectID: item.project.ID, Base: item.baseName, Branch: item.branch}
		if item.problem != nil {
			row.Error = item.problem.Error()
		}
		plan.Members = append(plan.Members, row)
	}
	return plan
}

func (h *Harness) planTask(req Request) (taskPlan, []plannedMember, error) {
	planned, err := h.taskProjects(req.Members, nil, req.SpaceID)
	if err != nil {
		return taskPlan{}, nil, err
	}
	naming := h.taskNaming(req)
	if err := h.planTaskBranches(planned, naming); err != nil {
		return taskPlan{}, nil, err
	}
	branch, typed := naming.name("", "")
	if len(planned) > 0 && !typed {
		branch = planned[0].branch
	}
	for _, item := range planned {
		if !typed && !item.attached {
			branch = item.branch
			break
		}
	}
	folder, err := h.taskFolder(taskName(req))
	return describeTaskPlan(planned, branch, folder), planned, err
}

func (h *Harness) planAddedMembers(p model.Project, req Request) ([]plannedMember, error) {
	current, err := h.db.TaskWorkspaces(p.ID)
	if err != nil {
		return nil, err
	}
	planned, err := h.taskProjects(req.Members, current, p.SpaceID)
	if err != nil {
		return nil, err
	}
	naming := h.taskNaming(Request{Name: p.DisplayName, BranchName: req.BranchName})
	naming.fallback = p.Task.Branch
	return planned, h.planTaskBranches(planned, naming)
}

func (a *API) createTask(req Request) (taskCreated, error) {
	h := a.Harness
	var result taskCreated
	name := taskName(req)
	if name == "" {
		return result, errors.New("Enter a task name, a branch or a message")
	}
	if len(req.Members) < 2 {
		return result, errors.New("Choose at least two repositories")
	}
	if req.Issue != nil && !jiraKey.MatchString(req.Issue.Key) {
		return result, errors.New("Invalid issue key")
	}
	send := !req.Draft && (strings.TrimSpace(req.Prompt) != "" || model.HasTurnAttachment(req.Attachments))
	if send {
		if err := h.checkTaskPrompt(req); err != nil {
			return result, err
		}
	}
	h.creationMu.Lock()
	created, err := h.createTaskLocked(req, name, send)
	h.creationMu.Unlock()
	if err != nil {
		return created, err
	}
	h.startTaskChat(created.Project.ID, false)
	return created, nil
}

func (h *Harness) checkTaskPrompt(req Request) error {
	if model.TurnInputSize(req.Prompt, req.Attachments) > 64000 {
		return errors.New("An agent’s first message can contain up to 64,000 bytes")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	p, ok := h.findProviderLocked(req.Agent.Provider)
	if !ok {
		return errors.New("Choose a provider")
	}
	adapter := h.adapters[p.Kind]
	if adapter == nil {
		return errors.New("Unsupported provider kind")
	}
	return validateAttachments(req.Attachments, adapter.Capabilities(req.Agent.Model).Images)
}

func (h *Harness) createTaskLocked(req Request, name string, send bool) (taskCreated, error) {
	var result taskCreated
	plan, planned, err := h.planTask(req)
	if err != nil {
		return result, err
	}
	if err := taskPlanProblem(planned); err != nil {
		return result, err
	}
	p := workspaces.Project(plan.Folder, "folder", time.Now().UTC())
	p.DisplayName = name
	p.SpaceID = req.SpaceID
	if p.SpaceID == "" {
		p.SpaceID = planned[0].project.SpaceID
	}
	p.Task = &model.WorkTask{Branch: plan.Branch, BaseRef: sharedTaskBase(planned), OwnsFolder: true}
	if req.Issue != nil {
		p.Task.IssueSite, p.Task.IssueKey, p.Task.IssueURL = req.Issue.SiteID, req.Issue.Key, req.Issue.URL
	}
	if err := h.planTaskMembers(planned, p.ID, name, plan.Folder, req.Issue); err != nil {
		return result, err
	}
	if err := os.MkdirAll(plan.Folder, 0o755); err != nil {
		return result, fmt.Errorf("Create the task folder: %w", err)
	}
	if err := h.db.AddProject(p); err != nil {
		_ = os.Remove(plan.Folder)
		return result, err
	}
	h.taskFolders.Store(filepath.Clean(plan.Folder), p.ID)
	discard := func(cause error) (taskCreated, error) {
		_ = h.db.HideTask(p.ID)
		_ = os.Remove(plan.Folder)
		return taskCreated{}, cause
	}
	folder, err := h.taskWorkspace(p)
	if err != nil {
		return discard(err)
	}
	title := model.ChatTitle(req.Prompt)
	if title == "" {
		title = "New chat"
	}
	settings := req.Settings
	if settings.Mode == "" {
		settings.Mode = req.Agent.PermissionMode
	}
	thread, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: folder.ID, Title: title, Provider: req.Agent.Provider, Model: req.Agent.Model, Settings: settings, Issue: req.Issue})
	if err != nil {
		return discard(err)
	}
	if send {
		if err := h.queueTaskPrompt(thread, req); err != nil {
			return discard(err)
		}
	}
	p, err = h.db.UpdateProject(p.ID, func(row *model.Project) error { row.Task.ThreadID = thread.ID; return nil })
	if err != nil {
		return discard(err)
	}
	ids, err := h.joinTask(p, planned)
	if err != nil {
		return result, err
	}
	return taskCreated{Project: p, WorkspaceID: folder.ID, Thread: thread, Members: ids, Queued: send}, nil
}

func (h *Harness) queueTaskPrompt(thread Thread, req Request) error {
	id, err := newID()
	if err != nil {
		return err
	}
	if err := h.db.SetQueuePause(thread.ID, true, taskQueueReason); err != nil {
		return err
	}
	settings := thread.Settings
	settings.Plan = req.Settings.Plan
	message := model.QueuedMessage{ID: id, ThreadID: thread.ID, Prompt: strings.TrimSpace(req.Prompt), Provider: req.Agent.Provider, Attachments: req.Attachments, Settings: settings, State: model.QueueWaiting, CreatedAt: time.Now().UTC()}
	if req.Agent.Model != "" {
		message.Model = &req.Agent.Model
	}
	_, err = h.db.EnqueueMessage(message)
	return err
}

func (h *Harness) startTaskChat(taskID string, force bool) {
	h.taskStartMu.Lock()
	defer h.taskStartMu.Unlock()
	p, err := h.task(taskID)
	if err != nil || p.Task.ThreadID == "" {
		return
	}
	snap, err := h.db.GetThreadState(p.Task.ThreadID)
	if err != nil || !snap.Thread.QueuePaused || snap.Thread.QueuePauseReason != taskQueueReason {
		return
	}
	members, err := h.db.TaskWorkspaces(taskID)
	if err != nil || len(members) == 0 {
		return
	}
	for _, w := range members {
		if !force && !w.TaskReady || !taskCheckoutUsable(w) {
			return
		}
	}
	_ = h.ResumeQueue(p.Task.ThreadID)
}

func (h *Harness) memberReady(id string) {
	w, err := h.db.UpdateWorkspace(id, func(row *model.Workspace) error { row.TaskReady = row.TaskID != ""; return nil })
	if err == nil && w.TaskID != "" {
		h.startTaskChat(w.TaskID, false)
	}
}

func (h *Harness) addTaskMembers(req Request) ([]string, error) {
	h.creationMu.Lock()
	ids, err := h.addTaskMembersLocked(req)
	h.creationMu.Unlock()
	if err == nil {
		h.startTaskChat(req.ID, false)
	}
	return ids, err
}

func (h *Harness) addTaskMembersLocked(req Request) ([]string, error) {
	p, err := h.task(req.ID)
	if err != nil {
		return nil, err
	}
	if len(req.Members) == 0 {
		return nil, errors.New("Choose a repository")
	}
	planned, err := h.planAddedMembers(p, req)
	if err != nil {
		return nil, err
	}
	if err := taskPlanProblem(planned); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(p.Path, 0o755); err != nil {
		return nil, err
	}
	var issue *model.LinkedIssue
	if p.Task.IssueKey != "" {
		issue = &model.LinkedIssue{Key: p.Task.IssueKey, Title: p.DisplayName, URL: p.Task.IssueURL}
	}
	if err := h.planTaskMembers(planned, p.ID, p.DisplayName, p.Path, issue); err != nil {
		return nil, err
	}
	return h.joinTask(p, planned)
}

func (h *Harness) cancelCreation(ctx context.Context, id string) error {
	if cancel, ok := h.creationCancels.Load(id); ok {
		cancel.(context.CancelFunc)()
	}
	for range 150 {
		w, err := h.db.Workspace(id)
		if err != nil || w.SetupState != "creating" {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
	return errors.New("Workspace setup in progress")
}

func (h *Harness) taskMembers(id string, ids []string) (model.Project, []model.Workspace, error) {
	p, err := h.task(id)
	if err != nil {
		return p, nil, err
	}
	rows, err := h.db.TaskWorkspaces(id)
	if err != nil {
		return p, nil, err
	}
	if ids == nil {
		return p, rows, nil
	}
	chosen := slices.DeleteFunc(slices.Clone(rows), func(w model.Workspace) bool { return !slices.Contains(ids, w.ID) })
	if len(chosen) != len(ids) {
		return p, nil, errors.New("The repositories of this task changed. Try again.")
	}
	return p, chosen, nil
}

func (h *Harness) checkTaskIdle(p model.Project) error {
	threads, err := h.db.ListThreads(p.Path, true)
	if err != nil {
		return err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, t := range threads.Threads {
		if h.active[t.ID] != nil {
			return errors.New("Stop the shared chat of this task first")
		}
	}
	return nil
}

func (h *Harness) dropUncreated(ctx context.Context, w model.Workspace) (bool, error) {
	if w.SetupState == "creating" {
		if err := h.cancelCreation(ctx, w.ID); err != nil {
			return false, err
		}
		fresh, err := h.db.Workspace(w.ID)
		if err != nil {
			return true, nil
		}
		w = fresh
	}
	if w.Head != "" || w.SetupState != "failed" {
		return false, nil
	}
	if p, err := h.db.Project(w.ProjectID); err == nil {
		h.discardPartialWorktree(p, w)
	}
	return true, h.db.CancelWorkspace(w)
}

func (h *Harness) discardPartialWorktree(p model.Project, w model.Workspace) {
	if w.Head != "" || w.IsMain || w.PreserveBranchOnDelete || w.Path == "" || w.Branch == "" {
		return
	}
	catalog, err := gitCatalog(p.Path)
	if err != nil || catalog[w.Path].branch != w.Branch {
		return
	}
	if _, err := git(p.Path, "worktree", "remove", "--", w.Path); err == nil {
		_, _ = git(p.Path, "branch", "-d", "--", w.Branch)
	}
}

func (h *Harness) resumeTasks() {
	select {
	case <-h.ctx.Done():
		return
	case <-time.After(3 * time.Second):
	}
	h.taskFolders.Range(func(_, id any) bool {
		h.startTaskChat(id.(string), false)
		return h.ctx.Err() == nil
	})
}

func (h *Harness) detachTaskMembers(ctx context.Context, req Request) error {
	p, members, err := h.taskMembers(req.ID, req.IDs)
	if err != nil {
		return err
	}
	if err := h.checkTaskIdle(p); err != nil {
		return err
	}
	for _, w := range members {
		dropped, err := h.dropUncreated(ctx, w)
		if err != nil {
			return err
		}
		if dropped {
			continue
		}
		if _, err := h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.TaskID, row.TaskReady = "", false; return nil }); err != nil {
			return err
		}
		unlinkTaskCheckout(p.Path, w.Path)
	}
	h.startTaskChat(p.ID, false)
	return nil
}

func (h *Harness) deleteTask(ctx context.Context, req Request) (any, error) {
	p, members, err := h.taskMembers(req.ID, nil)
	if err != nil {
		return nil, err
	}
	if err := h.checkTaskIdle(p); err != nil {
		return nil, err
	}
	kept := []string{}
	for _, w := range members {
		dropped, err := h.dropUncreated(ctx, w)
		if err != nil {
			return nil, err
		}
		if !dropped && !slices.Contains(req.IDs, w.ID) {
			kept = append(kept, w.ID)
		}
	}
	var removed any
	if len(req.IDs) > 0 {
		result, err := h.removalRequest(ctx, "workspace/delete", Request{IDs: req.IDs, ForceRemoval: req.ForceRemoval, LossToken: req.LossToken, BranchAction: req.BranchAction})
		if err != nil {
			return nil, err
		}
		if partial, ok := result.(map[string]any); ok && partial["failure"] != nil {
			return partial, nil
		}
		removed = result
	}
	threads, err := h.db.ListThreads(p.Path, true)
	if err != nil {
		return nil, err
	}
	for _, t := range threads.Threads {
		h.pool.Evict(t.ID)
	}
	if err := h.db.HideTask(p.ID); err != nil {
		return nil, err
	}
	removeTaskFolder(p)
	return map[string]any{"kept": kept, "removed": removed}, nil
}

func (h *Harness) restoreTask(req Request) (model.Project, error) {
	p, err := h.db.RestoreTask(req.ID, req.IDs)
	if err != nil {
		return p, err
	}
	if err := os.MkdirAll(p.Path, 0o755); err != nil {
		return p, err
	}
	h.taskFolders.Store(filepath.Clean(p.Path), p.ID)
	rows, err := h.db.TaskWorkspaces(p.ID)
	if err != nil {
		return p, err
	}
	for _, w := range rows {
		if owner, err := h.db.Project(w.ProjectID); err == nil {
			linkTaskCheckout(p.Path, w, owner)
		}
	}
	return p, nil
}

func (h *Harness) taskContext(folder string) string {
	members := h.taskCheckouts(folder)
	if len(members) == 0 {
		return ""
	}
	var text strings.Builder
	fmt.Fprintf(&text, "This chat covers one task in several Git repositories. The working folder is %s. Repositories of the task:\n", folder)
	for _, w := range members {
		name := filepath.Base(w.Path)
		if p, err := h.db.Project(w.ProjectID); err == nil {
			name = p.DisplayName
		}
		fmt.Fprintf(&text, "- %s: %s (branch %s)\n", name, w.Path, w.Branch)
	}
	text.WriteString("Each repository is a separate checkout: run Git, builds and tests inside its folder and stay on its branch. Read AGENTS.md or CLAUDE.md of a repository before changing it. Work only in these repositories.")
	return text.String()
}

func (h *Harness) withTaskContext(thread model.Thread, remoteID, prompt string) string {
	if h.taskOf(thread.Repo) == "" || strings.HasPrefix(strings.TrimSpace(prompt), "/") {
		return prompt
	}
	text := h.taskContext(thread.Repo)
	if text == "" {
		return prompt
	}
	key := "task-context/" + thread.ID
	mark := fmt.Sprintf("%x", sha256.Sum256([]byte(text)))
	if saved, _, err := h.db.GetSetting(key); err == nil && saved == mark && remoteID != "" {
		return prompt
	}
	_ = h.db.SetSetting(key, mark)
	return text + "\n\n" + prompt
}

func (a *API) taskRoute(ctx context.Context, route string, req Request) (any, error) {
	h := a.Harness
	if h == nil || h.db == nil {
		return nil, errors.New("Workspace store is unavailable")
	}
	switch route {
	case "task/preview":
		return h.previewTask(req)
	case "task/status":
		return h.taskStatus(ctx, req.IDs)
	case "task/branches":
		return h.taskBranches(ctx, req)
	case "task/create":
		return a.createTask(req)
	case "task/add":
		return h.addTaskMembers(req)
	case "task/detach":
		return true, h.detachTaskMembers(ctx, req)
	case "task/delete":
		return h.deleteTask(h.ctx, req)
	case "task/restore":
		return h.restoreTask(req)
	case "task/start":
		h.startTaskChat(req.ID, true)
		return true, nil
	case "task/repositories":
		return a.taskRepositories(ctx, req)
	case "task/connect":
		return a.connectTaskRepository(ctx, req)
	}
	return nil, errors.New("Unknown task operation")
}
