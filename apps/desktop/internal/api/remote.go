package api

import (
	"bytes"
	"cmp"
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestrator"
	"github.com/stormhop/soviff/apps/desktop/internal/remote"
	dbstore "github.com/stormhop/soviff/apps/desktop/internal/store"
)

var errRemoteChanged = errors.New("remote target changed")

func (h *Harness) RemoteProviders(project string) ([]Provider, error) {
	var spaceID string
	if project != dbstore.ApplicationScope {
		p, err := h.db.Project(project)
		if err != nil || p.Task != nil {
			return nil, errRemoteChanged
		}
		spaceID = p.SpaceID
	}
	providers, err := h.Providers()
	if err != nil {
		return nil, err
	}
	h.mu.Lock()
	disabled := h.appSettingsLocked().ForSpace(spaceID).DisabledAgents
	h.mu.Unlock()
	return slices.DeleteFunc(providers, func(v Provider) bool { return slices.Contains(disabled, v.ID) || !v.Ready }), nil
}

func (h *Harness) remoteTarget(ctx context.Context, project string, c remote.Command, snap ThreadSnapshot) error {
	if ctx.Err() != nil {
		return errRemoteChanged
	}
	scratch := project == dbstore.ApplicationScope && c.Workspace == dbstore.ScratchScope
	if scratch {
		if c.Branch != "" || c.Action != "create" && !snap.Thread.IsProjectless() {
			return errRemoteChanged
		}
	} else {
		ws, err := h.db.Workspace(c.Workspace)
		if err != nil || ws.IsArchived || project != dbstore.ApplicationScope && (ws.ProjectID != project || ws.TaskID != "") {
			return errRemoteChanged
		}
		if ws.TaskID != "" {
			if _, err = h.db.Project(ws.TaskID); err != nil {
				return errRemoteChanged
			}
		}
		branch := ws.Branch
		if branch == "" {
			branch = snap.Thread.Branch
		}
		if branch == "" {
			branch = ws.DisplayName
		}
		if c.Branch != branch || c.Action != "create" && snap.Thread.WorkspaceID != c.Workspace {
			return errRemoteChanged
		}
	}
	if c.Action == "create" {
		return nil
	}
	th := snap.Thread
	if th.ID != c.Thread || th.Provider != c.Provider || th.Settings.Mode != c.Mode || th.Archived || th.Team != nil && project != dbstore.ApplicationScope {
		return errRemoteChanged
	}
	if _, err := h.db.ProjectChatStatus(ctx, project, th.ID); err != nil {
		return errRemoteChanged
	}
	turn := ""
	if len(snap.Turns) > 0 {
		turn = snap.Turns[len(snap.Turns)-1].ID
	}
	if turn != c.Turn {
		return errRemoteChanged
	}
	active := orchestrator.IsActiveStatus(th.Status)
	if c.Action == "send" && active || c.Action != "send" && !active {
		return errRemoteChanged
	}
	return nil
}

func (h *Harness) createRemote(ctx context.Context, project string, c remote.Command) (Thread, remote.Result) {
	stale := remote.Result{State: "stale"}
	failed := remote.Result{State: "failed"}
	invalid := remote.Result{State: "invalid"}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.remoteTarget(ctx, project, c, ThreadSnapshot{}) != nil {
		return Thread{}, stale
	}
	workspace := c.Workspace
	scratch := project == dbstore.ApplicationScope && workspace == dbstore.ScratchScope
	var spaceID string
	if scratch {
		workspace = ""
	} else {
		ws, err := h.db.Workspace(workspace)
		if err != nil {
			return Thread{}, stale
		}
		p, err := h.db.Project(ws.ProjectID)
		if err != nil || p.Task != nil && project != dbstore.ApplicationScope {
			return Thread{}, stale
		}
		spaceID = p.SpaceID
	}
	agent, ok := h.findProviderLocked(c.Provider)
	if !ok || agent.ID != c.Provider || slices.Contains(h.appSettingsLocked().ForSpace(spaceID).DisabledAgents, agent.ID) {
		return Thread{}, invalid
	}
	mode := cmp.Or(c.NextMode, "ask")
	if !slices.Contains(remoteModes(agent), mode) {
		return Thread{}, invalid
	}
	if _, err := h.agentExecutable(agent); err != nil {
		return Thread{}, failed
	}
	th, err := h.createAssignedThreadLocked(ThreadCreateRequest{Provider: agent.ID, Projectless: scratch, WorkspaceID: workspace, Model: c.Model, Settings: model.TurnSettings{Mode: mode, Effort: c.Effort}}, nil, nil, "", "")
	if err != nil {
		return Thread{}, failed
	}
	return th, remote.Result{State: "created", Thread: th.ID}
}

func (h *Harness) ExecuteRemote(ctx context.Context, project string, c remote.Command) remote.Result {
	stale := remote.Result{State: "stale", Thread: c.Thread}
	failed := remote.Result{State: "failed", Thread: c.Thread}
	invalid := remote.Result{State: "invalid"}
	if ctx.Err() != nil || c.Workspace == "" || c.Provider == "" {
		return invalid
	}
	if c.Model != "" || c.Effort != "" {
		if !h.remoteModelAllowed(c.Provider, c.Model, c.Effort) {
			return remote.Result{State: "model", Thread: c.Thread}
		}
	}
	if c.Action == "create" {
		th, result := h.createRemote(ctx, project, c)
		if result.State != "created" || c.Text == "" {
			return result
		}
		c.Action, c.Thread, c.Mode, c.NextMode = "send", th.ID, th.Settings.Mode, ""
		if th.Branch != "" && c.Workspace != dbstore.ScratchScope {
			c.Branch = cmp.Or(c.Branch, th.Branch)
		}
		if sent := h.ExecuteRemote(ctx, project, c); sent.State != "sent" && sent.State != "queued" {
			result.Unsent = true
		}
		return result
	}
	if c.Thread == "" {
		return invalid
	}
	if _, err := h.db.ProjectChatStatus(ctx, project, c.Thread); err != nil {
		return stale
	}
	if c.Action == "allow" || c.Action == "deny" {
		h.approvalMu.Lock()
		defer h.approvalMu.Unlock()
		_, a, err := h.db.FindApprovalByID(c.Approval)
		if err != nil || a.ThreadID != c.Thread || a.TurnID != c.Turn || c.Turn == "" {
			return stale
		}
		if a.Status != "pending" {
			if a.Decision == "allow" || a.Decision == "deny" || a.Decision == "always" {
				stale.Decision = a.Decision
			}
			return stale
		}
		if !remote.CanDecide(a, c.Action) {
			return invalid
		}
		snap, err := h.db.GetThreadState(c.Thread)
		if err != nil || h.remoteTarget(ctx, project, c, snap) != nil {
			return stale
		}
		resolved, err := h.respondApprovalLocked(c.Approval, c.Action, "", nil, "remote")
		if errors.Is(err, dbstore.ErrAlreadyResolved) {
			return stale
		}
		if err != nil {
			return failed
		}
		return remote.Result{State: "resolved", Decision: resolved.Decision, Thread: c.Thread}
	}
	if c.Action == "stop" {
		h.mu.Lock()
		defer h.mu.Unlock()
		snap, err := h.db.GetThreadState(c.Thread)
		if err != nil || c.Turn == "" || h.remoteTarget(ctx, project, c, snap) != nil {
			return stale
		}
		cancel := h.active[c.Thread]
		if cancel == nil {
			return stale
		}
		h.cancelChatRetryLocked(c.Thread)
		cancel()
		return remote.Result{State: "stopping", Thread: c.Thread}
	}
	if c.Action != "send" && c.Action != "queue" && c.Action != "steer" || strings.HasPrefix(strings.TrimSpace(c.Text), "/") {
		return invalid
	}
	snap, err := h.db.GetThreadState(c.Thread)
	if err != nil || h.remoteTarget(ctx, project, c, snap) != nil {
		return stale
	}
	delivery := "queue"
	if c.Action == "steer" {
		delivery = "steer"
	}
	settings := snap.Thread.Settings
	var choice *string
	if c.Model != "" {
		if c.Model != snap.Thread.Model {
			settings.ServiceTier = ""
		}
		choice = &c.Model
		settings.Effort = c.Effort
	}
	if c.NextMode != "" {
		h.mu.Lock()
		agent, ok := h.findProviderLocked(c.Provider)
		h.mu.Unlock()
		if !ok || !slices.Contains(remoteModes(agent), c.NextMode) {
			return invalid
		}
		settings.Mode = c.NextMode
	}
	var files []model.Attachment
	for _, upload := range c.Uploads {
		data, e := base64.StdEncoding.DecodeString(upload.Data)
		if e != nil || len(data) == 0 || len(data) > remote.MaxUpload {
			return invalid
		}
		mime := http.DetectContentType(data)
		if inlineImageMimeTypes[mime] {
			files = append(files, model.Attachment{Kind: "image", Label: chatAttachmentName(upload.Name), MimeType: mime, Content: upload.Data})
			continue
		}
		file, e := storeChatAttachment(h.store.Dir, upload.Name, mime, bytes.NewReader(data))
		if e != nil {
			return failed
		}
		files = append(files, file)
	}
	result, err := h.sendChecked(ThreadSendRequest{Attachments: files, ID: c.Thread, Repo: snap.Thread.Repo, Provider: c.Provider, Prompt: c.Text, Model: choice, Settings: settings, Delivery: delivery}, "", false, "", func(current ThreadSnapshot) error {
		if current.Thread.Settings != snap.Thread.Settings {
			return errRemoteChanged
		}
		if c.Action == "steer" {
			agent, ok := h.findProviderLocked(c.Provider)
			if !ok || agent.Kind != "codex" && agent.Kind != "claude" {
				return errRemoteChanged
			}
		}
		return h.remoteTarget(ctx, project, c, current)
	})
	if errors.Is(err, errRemoteChanged) {
		return stale
	}
	if err != nil {
		return failed
	}
	state := "sent"
	if result.QueuedID != "" && slices.ContainsFunc(result.Queue, func(q model.QueuedMessage) bool { return q.ID == result.QueuedID }) {
		state = "queued"
	}
	return remote.Result{State: state, Thread: c.Thread}
}
