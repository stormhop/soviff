package api

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"io"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

func (h *Harness) creationRoute(route string, r Request) (any, error) {
	if h == nil || h.db == nil {
		return nil, errors.New("Workspace store unavailable")
	}
	h.creationMu.Lock()
	defer h.creationMu.Unlock()
	var w model.Workspace
	var err error
	if r.ID != "" {
		w, err = h.db.Workspace(r.ID)
		if err != nil {
			return nil, err
		}
		if r.ProjectID != "" && r.ProjectID != w.ProjectID {
			return nil, errors.New("Workspace belongs to another project")
		}
		r.ProjectID = w.ProjectID
	}
	p, err := h.db.Project(r.ProjectID)
	if err != nil {
		return nil, err
	}
	switch route {
	case "workspace/setup/log":
		if w.SetupLog == "" {
			return "", nil
		}
		f, err := os.Open(filepath.Join(h.store.Dir, "setup-logs", w.ID+".log"))
		if os.IsNotExist(err) {
			return "", nil
		}
		if err != nil {
			return nil, err
		}
		defer f.Close()
		info, err := f.Stat()
		if err != nil {
			return nil, err
		}
		data, err := io.ReadAll(io.NewSectionReader(f, max(0, info.Size()-65536), 65536))
		return string(data), err
	case "project/branches":
		raw, err := git(p.Path, "for-each-ref", "--sort=refname", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads", "refs/remotes")
		if err != nil {
			return nil, err
		}
		out := []string{}
		for _, line := range strings.Split(strings.TrimSpace(raw), "\n") {
			if line != "" && strings.Contains(strings.ToLower(line), strings.ToLower(r.Search)) {
				out = append(out, line)
			}
		}
		return out, nil
	case "project/hooks/get":
		root := p.Path
		if w.ID != "" {
			root = w.Path
		}
		config, err := workspaces.EffectiveHooks(p, root, w.CreatedWithAgent != "")
		message := ""
		if err != nil {
			message = err.Error()
		}
		return map[string]any{"hooks": config, "error": message, "trusted": config.Hash != "" && config.Hash == p.TrustedSetupHash, "policy": p.SetupRunPolicy}, nil
	case "workspace/create/preview":
		w, err := h.newWorkspace(p, r, true)
		if errors.Is(err, errGitLabBranchBusy) {
			rows, listErr := h.db.Workspaces(p.ID)
			if listErr != nil {
				return nil, listErr
			}
			for _, row := range rows {
				if row.Branch == r.BranchName && row.HiddenAt == nil && !row.IsArchived && !row.PathUnavailable {
					return map[string]any{"workspaceId": row.ID, "name": row.DisplayName, "path": row.Path, "existing": true, "branch": row.Branch, "baseRef": row.Branch, "localRevision": row.Head}, nil
				}
			}
		}
		if err != nil {
			return nil, err
		}
		result := map[string]any{"name": w.DisplayName, "branch": w.Branch, "path": w.Path, "existing": w.PreserveBranchOnDelete, "baseRef": w.BaseRef}
		if r.Source.Kind == gitLabWorktree {
			local, err := commitRef(p.Path, w.BaseRef)
			result["needsFetch"] = !w.PreserveBranchOnDelete && err != nil
			result["localRevision"] = local
		}
		return result, nil
	case "workspace/create":
		return h.newWorkspace(p, r, false)
	case "workspace/create/cancel":
		if cancel, ok := h.creationCancels.Load(w.ID); ok && w.SetupState == "creating" {
			cancel.(context.CancelFunc)()
			return true, nil
		}
		return nil, errors.New("Workspace is no longer being created")
	case "project/hooks/trust":
		if w.ID == "" {
			rows, err := h.db.Workspaces(p.ID)
			if err != nil {
				return nil, err
			}
			for _, row := range rows {
				if row.SetupState == "needs-trust" && row.SetupHash == r.Hash {
					if w.ID != "" {
						return nil, errors.New("Select a workspace")
					}
					w = row
				}
			}
		}
		if w.SetupState != "needs-trust" || r.Hash == "" {
			return nil, errors.New("Setup request is no longer active")
		}
	case "workspace/setup/retry":
		r = Request{}
		if w.SetupState != "failed" || w.SetupLog == "" || w.IsArchived {
			return nil, errors.New("No failed setup to retry")
		}
		if !w.SetupPrepared {
			h.discardPartialWorktree(p, w)
			return true, h.launchPreparation(p, w, true)
		}
	}
	return true, h.launchSetup(p, w, r)
}

func (h *Harness) newWorkspace(p model.Project, r Request, preview bool) (model.Workspace, error) {
	if r.ParentID != "" {
		h.removalMu.Lock()
		defer h.removalMu.Unlock()
	}
	w, err := h.planWorkspace(p, r)
	if err != nil {
		return w, err
	}
	if preview {
		w.BaseRef, err = workspaces.WorktreeBase(p, w, func(args ...string) (string, error) {
			out, err := git(p.Path, args...)
			return strings.TrimSpace(out), err
		})
		return w, err
	}
	return w, h.launchPreparation(p, w, false)
}

func (h *Harness) planWorkspace(p model.Project, r Request) (model.Workspace, error) {
	var w model.Workspace
	if p.Kind != "git" || p.HiddenAt != nil {
		return w, errors.New("Select a Git project")
	}
	settings := h.currentAppSettings()
	if p.BranchPrefix == "" {
		p.BranchPrefix = settings.BranchPrefix
	}
	if p.KeepLocalMainUpToDate == nil {
		p.KeepLocalMainUpToDate = settings.KeepLocalMainUpToDate
	}
	if !slices.Contains([]string{"", "run", "default", "skip"}, r.RunSetup) {
		return w, errors.New("Invalid setup decision")
	}
	if r.Agent.Provider != "" && len(r.Note) > 64000 {
		return w, errors.New("An agent’s first message can contain up to 64,000 bytes")
	}
	if len(r.Note) > 64<<10 {
		return w, errors.New("Paste is too large for the note field")
	}
	if r.ParentID != "" {
		parent, err := h.db.Workspace(r.ParentID)
		if err != nil || parent.ProjectID != p.ID || parent.IsArchived {
			return w, errors.New("Invalid parent workspace")
		}
	}
	var dirs []string
	if r.SparsePresetID != "" {
		dirs = p.SparsePresets[r.SparsePresetID]
		if strings.TrimSpace(r.SparsePresetID) == "" || len(dirs) == 0 {
			return w, errors.New("Unknown sparse preset")
		}
	}
	name := strings.TrimSpace(r.Name)
	if name == "" {
		name = strings.TrimSpace(r.Source.Value)
	}
	if name == "" {
		name = strings.TrimSpace(settings.DefaultWorktreeName)
		if name == "" || name == "marine-creatures" {
			name = marineNames[rand.IntN(len(marineNames))]
		}
	}
	var linked *model.WorkspaceAttachment
	if r.Source.Kind == "smart" || slices.Contains([]string{"github", "gitlab", "jira", gitLabWorktree}, r.Source.Kind) {
		linked = workspaces.LinkedSource(r.Source.Value)
		if linked != nil {
			name = linked.Identifier
		} else if r.Source.Kind != "smart" {
			return w, errors.New("Invalid linked item URL")
		}
	}
	slug := taskBranchSlug(name)
	if slug == "" {
		slug = "workspace"
	}
	branch := r.BranchName
	existing := false
	switch r.Source.Kind {
	case "", "smart", "name", "orchestration", "github", "gitlab", "jira":
	case gitLabWorktree:
		var err error
		existing, r.BaseRef, err = gitLabWorktreeSource(p.Path, linked, branch, r.ExpectedSHA)
		if err != nil {
			return w, err
		}
	case "branch":
		value := r.Source.Value
		if value == "" || strings.HasPrefix(value, "-") {
			return w, errors.New("Invalid branch")
		}
		if _, err := git(p.Path, "show-ref", "--verify", "--quiet", "refs/heads/"+value); err == nil {
			existing = true
			branch = value
		} else if _, err := git(p.Path, "show-ref", "--verify", "--quiet", "refs/remotes/"+value); err == nil {
			r.BaseRef = value
			if branch == "" {
				_, branch, _ = strings.Cut(value, "/")
			}
		} else if branch == "" {
			branch = value
		}
	default:
		return w, errors.New("Unknown workspace source")
	}
	if branch == "" {
		branch = p.BranchPrefix + slug
	}
	if validated, err := git(p.Path, "check-ref-format", "--branch", branch); err != nil || strings.TrimSpace(validated) != branch {
		return w, errors.New("Invalid branch name")
	}
	parent, err := worktreeDirectory(p.WorktreeBasePath)
	if err != nil {
		return w, err
	}
	if parent == "" && settings.WorkspaceDirectory != "" {
		global, err := worktreeDirectory(settings.WorkspaceDirectory)
		if err != nil {
			return w, err
		}
		parent = filepath.Join(global, filepath.Base(p.Path))
	}
	if parent == "" {
		parent = filepath.Join(h.store.Dir, "worktrees", filepath.Base(p.Path))
	}
	if r.taskFolder != "" {
		parent, slug = r.taskFolder, r.taskLabel
	}
	parent, err = resolveProspectivePath(parent)
	if err != nil {
		return w, err
	}
	rows, err := h.db.Workspaces("")
	if err != nil {
		return w, err
	}
	hidden, err := h.db.HiddenWorkspaces(p.ID)
	if err != nil {
		return w, err
	}
	rows = append(rows, hidden...)
	reserved := map[string]bool{}
	used := map[string]bool{}
	for _, row := range rows {
		reserved[row.Path] = true
		if row.ProjectID == p.ID {
			used[row.Branch] = true
		}
	}
	fixedBranch := existing || r.Source.Kind == gitLabWorktree
	if fixedBranch && used[branch] {
		if r.Source.Kind == gitLabWorktree {
			return w, errGitLabBranchBusy
		}
		return w, fmt.Errorf("Branch %q is already checked out in another workspace", branch)
	}
	var path, candidate string
	for i := 1; ; i++ {
		suffix := ""
		if i > 1 {
			suffix = fmt.Sprintf("-%d", i)
		}
		path = filepath.Join(parent, slug+suffix)
		candidate = branch
		if !fixedBranch {
			candidate += suffix
		}
		if reserved[path] || !fixedBranch && used[candidate] {
			continue
		}
		if _, err := os.Lstat(path); err == nil {
			continue
		} else if !os.IsNotExist(err) {
			return w, err
		}
		if !fixedBranch {
			if _, err := git(p.Path, "show-ref", "--verify", "--quiet", "refs/heads/"+candidate); err == nil {
				continue
			}
		}
		break
	}
	if err = ensureOutsideRepository(p.Path, path); err != nil {
		return w, err
	}
	w = workspaces.Checkout(p, model.Thread{Worktree: path, Branch: candidate, Title: name, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()})
	w.SetupState = "creating"
	if linked != nil {
		w.LinkedItems = []model.WorkspaceAttachment{*linked}
	}
	w.Status = "idle"
	w.BaseRef = r.BaseRef
	w.ParentID = r.ParentID
	w.CreatedWithAgent = r.Agent.Provider
	w.StartupModel = r.Agent.Model
	w.PermissionMode = r.Agent.PermissionMode
	w.Comment = r.Note
	w.SetupDecision = r.RunSetup
	w.PreserveBranchOnDelete = existing
	w.SparseDirectories = dirs
	w.CreationSource = r.Source.Kind
	w.BranchNameIsUserChosen = r.BranchName != ""
	w.SetupLog = filepath.Join(h.store.Dir, "setup-logs", w.ID+".log")
	if !fixedBranch {
		if err := validateWorktreeBase(p.Path, cmp.Or(w.BaseRef, p.WorktreeBaseRef)); err != nil {
			return w, err
		}
	}
	return w, nil
}
func (h *Harness) launchPreparation(p model.Project, w model.Workspace, retry bool) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return errors.New("Harness is closing")
	}
	if _, err := h.db.Project(p.ID); err != nil {
		return err
	}
	if retry {
		_, err := h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.SetupState = "creating"; row.SetupError = ""; return nil })
		if err != nil {
			return err
		}
	} else if err := h.db.InsertWorkspace(w); err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(h.ctx)
	h.creationCancels.Store(w.ID, cancel)
	h.wg.Add(1)
	go func() {
		defer h.wg.Done()
		defer cancel()
		err := h.prepareWorkspace(ctx, p, w)
		if err != nil {
			h.failWorkspace(w.ID, err)
		}
	}()
	return nil
}
func (h *Harness) failWorkspace(id string, err error) {
	if h.ctx.Err() != nil {
		return
	}
	_, _ = h.db.UpdateWorkspace(id, func(row *model.Workspace) error { row.SetupState = "failed"; row.SetupError = err.Error(); return nil })
}

func (h *Harness) prepareWorkspace(ctx context.Context, p model.Project, w model.Workspace) error {
	defer h.creationCancels.Delete(w.ID)
	lock, _ := h.checkoutLocks.LoadOrStore(p.ID, &sync.Mutex{})
	projectLock := lock.(*sync.Mutex)
	projectLock.Lock()
	var head string
	err := ctx.Err()
	if err == nil {
		if _, busy := h.gitWrites.LoadOrStore(p.Path, true); busy {
			err = errors.New("A Git operation is already in progress in this checkout")
		} else {
			if w.Head != "" {
				err = validateTaskWorktree(p.Path, w.Path, w.Branch, w.Head)
				if err == nil {
					head = w.Head
				}
			} else {
				if w.CreationSource == gitLabWorktree {
					err = prepareGitLabWorktree(ctx, p.Path, w)
				}
				refreshTaskBase(ctx, p.Path, w)
				if err == nil {
					head, err = workspaces.AddWorktree(ctx, p, w, gitWithContext)
				}
			}
			h.gitWrites.Delete(p.Path)
		}
	}
	projectLock.Unlock()
	if err == nil && len(w.SparseDirectories) > 0 {
		err = workspaces.ConfigureSparse(ctx, w, gitWithContext)
	}
	var warnings []string
	if err == nil {
		hooks, parseErr := workspaces.ReadHooks(p.Path)
		warnings, err = workspaces.ApplyPaths(ctx, p.Path, w.Path, p.SharedPaths, hooks.Shared)
		if parseErr != nil {
			warnings = append(warnings, parseErr.Error())
		}

	}
	h.creationMu.Lock()
	if ctx.Err() != nil {
		defer h.creationMu.Unlock()
		if h.ctx.Err() != nil || w.Head != "" {
			return errors.New("Workspace preparation interrupted")
		}
		if head != "" {
			if _, e := git(p.Path, "worktree", "remove", "--force", "--", w.Path); e != nil {
				return e
			}
			if !w.PreserveBranchOnDelete {
				if _, e := git(p.Path, "update-ref", "-d", "refs/heads/"+w.Branch, head); e != nil {
					return e
				}
			}
		}
		return h.db.CancelWorkspace(w)
	}
	if head != "" {
		updated, e := h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error {
			row.SetupPrepared = err == nil
			row.Head = head
			if row.BaseRef == "" {
				row.BaseRef = head
			}
			row.SetupWarnings = warnings
			row.SetupState = "setup"
			return nil
		})
		if e != nil {
			h.creationMu.Unlock()
			return e
		}
		w = updated
	}
	h.creationMu.Unlock()
	if err != nil {
		return err
	}
	return h.setupWorkspace(p, w, Request{})
}

func (h *Harness) launchSetup(p model.Project, w model.Workspace, r Request) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return errors.New("Harness is closing")
	}
	if _, err := h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.SetupState = "setup"; row.SetupError = ""; return nil }); err != nil {
		return err
	}
	h.wg.Add(1)
	go func() {
		defer h.wg.Done()
		if err := h.setupWorkspace(p, w, r); err != nil {
			h.failWorkspace(w.ID, err)
		}
	}()
	return nil
}
func (h *Harness) setupWorkspace(p model.Project, w model.Workspace, r Request) error {
	if err := validateTaskWorktree(p.Path, w.Path, w.Branch, w.Head); err != nil {
		return err
	}
	run := r.Decision != "skip" && w.SetupDecision != "skip" && (w.SetupDecision == "run" || p.SetupRunPolicy != "skip-by-default")
	hooks, err := workspaces.EffectiveHooks(p, w.Path, w.CreatedWithAgent != "")
	if err != nil && run {
		return err
	}
	if hooks.IssueCommand != "" && len(w.LinkedItems) > 0 {
		command := strings.ReplaceAll(hooks.IssueCommand, "{{artifact_url}}", "${SOVIFF_ARTIFACT_URL}")
		hooks.Setup = strings.TrimSpace(hooks.Setup + "\n" + command)
	}
	commands := hooks.Setup != ""
	for i, t := range hooks.Tabs {
		if t.Command != "" && (i != 0 || w.CreatedWithAgent == "") {
			commands = true
		}
	}
	if run && commands {
		if r.Hash == "" || r.Hash != hooks.Hash {
			if p.TrustedSetupHash != hooks.Hash || (p.SetupRunPolicy == "ask" || p.SetupRunPolicy == "ask-every-time") || r.Hash != "" {
				_, err = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error {
					row.SetupState = "needs-trust"
					row.SetupHash = hooks.Hash
					return nil
				})
				return err
			}
		} else if r.Always {
			_, err = h.db.UpdateProject(p.ID, func(project *model.Project) error { project.TrustedSetupHash = hooks.Hash; return nil })
			if err != nil {
				return err
			}
		}
	}
	for i := range hooks.Tabs {
		if !run || i == 0 && w.CreatedWithAgent != "" {
			hooks.Tabs[i].Command = ""
		}
	}
	_, err = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.DefaultTabs = hooks.Tabs; return nil })
	if err != nil {
		return err
	}

	if hooks.Policy != "wait-for-setup" {
		if err = h.startWorkspaceChat(p, w); err != nil {
			return err
		}
	}
	settings, e := (&API{Harness: h}).GetSettings()
	if e != nil {
		return e
	}
	spec := pty.Spec{WorkspaceID: w.ID, Cwd: w.Path, Shell: settings.TerminalShell, Limit: settings.TerminalLimit, Scrollback: settings.TerminalScrollback}
	spec.Args, _ = terminalShellArguments(settings.TerminalShellArgs)
	for i, t := range hooks.Tabs {
		if i == 0 && w.CreatedWithAgent != "" {
			continue
		}
		spec.ID = fmt.Sprintf("default-%s-%d", w.ID, i)
		spec.Title = t.Title
		spec.Color = t.Color
		spec.Command = t.Command
		if err = h.terminals.Call(h.ctx, h.store.Dir, "open", pty.Request{Spec: spec}, nil); err != nil {
			return err
		}
	}
	if run && hooks.Setup != "" {
		spec.ID = "setup-" + w.ID
		spec.Title = "Setup"
		spec.Color = ""
		spec.Command = ""
		spec.Script = workspaces.BashScript(hooks.Setup)
		spec.Env = workspaces.SetupEnvironment(p, w)
		if len(w.LinkedItems) > 0 {
			spec.Env = append(spec.Env, "SOVIFF_ARTIFACT_URL="+w.LinkedItems[0].URL)
		}
		spec.Log = w.SetupLog
		req := pty.Request{Spec: spec}
		if w.SetupPrepared {
			var sessions []pty.Info
			if err = h.terminals.Call(h.ctx, h.store.Dir, "list", req, &sessions); err != nil {
				return err
			}
			for _, s := range sessions {
				if s.ID == spec.ID && s.Exited {
					if err = h.terminals.Call(h.ctx, h.store.Dir, "close", req, nil); err != nil {
						return err
					}
				}
			}
		}
		if err = h.terminals.Call(h.ctx, h.store.Dir, "open", req, nil); err != nil {
			return err
		}
		var code int
		if err = h.terminals.Call(h.ctx, h.store.Dir, "wait", req, &code); err != nil {
			return err
		}
		if code != 0 {
			return fmt.Errorf("Setup failed: exit status %d (log: %s)", code, w.SetupLog)
		}
	}

	if hooks.Policy == "wait-for-setup" {
		if err = h.startWorkspaceChat(p, w); err != nil {
			return err
		}
	}
	_, err = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.SetupState = "ready"; row.SetupError = ""; return nil })
	return err
}

func (h *Harness) startWorkspaceChat(p model.Project, w model.Workspace) error {
	var err error
	if w.TaskID != "" {
		h.memberReady(w.ID)
	}
	if w.CreatedWithAgent == "" {
		return nil
	}
	settings := TurnSettings{Mode: w.PermissionMode}
	threadID := w.StartupThreadID
	if threadID != "" {
		snap, e := h.GetThread(threadID)
		if e != nil {
			return e
		}
		if len(snap.Turns) > 0 {
			return nil
		}
	} else {
		t, err := h.CreateThread(ThreadCreateRequest{WorkspaceID: w.ID, Title: w.DisplayName, Provider: w.CreatedWithAgent, Model: w.StartupModel, Settings: settings})
		if err != nil {
			return err
		}
		_, err = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.StartupThreadID = t.ID; return nil })
		if err != nil {
			return err
		}
		threadID = t.ID
	}
	if strings.TrimSpace(w.Comment) != "" {
		_, err = h.SendThread(ThreadSendRequest{ID: threadID, Repo: p.Path, Provider: w.CreatedWithAgent, Prompt: w.Comment, Settings: settings})
	}
	return err
}

func (h *Harness) recoverSetup(w model.Workspace) {
	defer h.wg.Done()
	req := pty.Request{Spec: pty.Spec{ID: "setup-" + w.ID, WorkspaceID: w.ID}}
	a := API{Store: h.store}
	if !a.hasTerminals() {
		h.failWorkspace(w.ID, errors.New("Workspace creation was interrupted"))
		return
	}
	var sessions []pty.Info
	if err := h.terminals.Call(h.ctx, h.store.Dir, "list", req, &sessions); err != nil {
		h.failWorkspace(w.ID, err)
		return
	}
	if !slices.ContainsFunc(sessions, func(s pty.Info) bool { return s.ID == req.ID && s.Log == w.SetupLog }) {
		h.failWorkspace(w.ID, errors.New("Workspace creation was interrupted"))
		return
	}
	var code int
	if err := h.terminals.Call(h.ctx, h.store.Dir, "wait", req, &code); err != nil {
		h.failWorkspace(w.ID, err)
		return
	}
	if code != 0 {
		h.failWorkspace(w.ID, fmt.Errorf("Setup failed: exit status %d (log: %s)", code, w.SetupLog))
		return
	}
	p, err := h.db.Project(w.ProjectID)
	if err == nil {
		err = h.startWorkspaceChat(p, w)
	}
	if err != nil {
		h.failWorkspace(w.ID, err)
		return
	}
	_, _ = h.db.UpdateWorkspace(w.ID, func(row *model.Workspace) error { row.SetupState = "ready"; row.SetupError = ""; return nil })
}
