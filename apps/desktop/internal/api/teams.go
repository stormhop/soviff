package api

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
)

func teamRole(t *model.Team, role string) (model.TeamRole, error) {
	switch role {
	case "coordinator":
		return t.Coordinator, nil
	case "implementation", "research":
		return t.Implementation, nil
	case "review":
		if t.Review != nil {
			return *t.Review, nil
		}
	}
	return model.TeamRole{}, errors.New("This role is not part of the team")
}

func (h *Harness) prepareTeam(req *ThreadSendRequest) (*model.Thread, error) {
	if h.db == nil || h.runtime.Load() == nil {
		return nil, errors.New("Team orchestration is unavailable")
	}
	cfg := h.currentAppSettings()
	if !cfg.OrchestrationEnabled {
		return nil, errors.New("Enable agent orchestration in Settings")
	}
	i := slices.IndexFunc(cfg.Teams, func(t model.Team) bool { return t.ID == req.TeamID })
	if i < 0 || cfg.Teams[i].Version != req.TeamVersion {
		return nil, errors.New("Team changed. Reload the teams before saving.")
	}
	team := cfg.Teams[i]
	var thread model.Thread
	if req.ID != "" {
		snap, e := h.db.GetThreadState(req.ID)
		if e != nil {
			return nil, e
		}
		if snap.Thread.Team != nil || len(snap.Turns) != 0 || snap.Thread.RemoteID != "" || len(snap.Queue) != 0 || snap.Thread.Status != model.ThreadIdle || snap.Thread.Archived {
			return nil, errors.New("Select a team in an empty chat")
		}
		thread = snap.Thread
	} else {
		id, err := newID()
		if err != nil {
			return nil, err
		}
		thread = model.Thread{ID: id, WorkspaceID: req.WorkspaceID, Title: "New chat", Status: model.ThreadIdle}
	}
	ws, err := h.availableWorkspace(thread.WorkspaceID)
	if err != nil {
		return nil, err
	}
	project, err := h.db.Project(ws.ProjectID)
	if err != nil {
		return nil, err
	}
	if req.Isolated || (req.WorkspaceID != "" && req.WorkspaceID != ws.ID) || (req.Repo != "" && resolveRealPath(req.Repo) != resolveRealPath(project.Path) && resolveRealPath(req.Repo) != resolveRealPath(ws.Path)) {
		return nil, errors.New("Team workspace does not match the chat")
	}
	if team.SeparateWorktrees && project.Kind != "git" {
		return nil, errors.New("Separate worktrees require a Git project")
	}
	thread.Repo, thread.WorkspacePath, thread.Team, thread.TeamRole = project.Path, ws.Path, &team, "coordinator"
	req.Repo = project.Path
	if err = pinTeamRole(req, thread); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(h.ctx, 60*time.Second)
	defer cancel()
	names := []string{"coordinator", "implementation"}
	if team.Review != nil {
		names = append(names, "review")
	}
	if err = h.checkTeamMembers(ctx, thread, cfg, names...); err != nil {
		return nil, err
	}
	return &thread, nil
}

func readOnlyWorker(t model.Thread) bool {
	return t.Team != nil && (t.Team.ReadOnly || t.TeamRole == "research") && t.TeamRole != "coordinator"
}

func pinTeamRole(req *ThreadSendRequest, t model.Thread) error {
	role, e := teamRole(t.Team, t.TeamRole)
	if e != nil {
		return e
	}
	if t.Team.AdaptiveEffort && t.TeamRole == "implementation" && req.Settings.Effort == "max" {
		role.Effort = "max"
	}
	if (req.Provider != "" && req.Provider != role.Provider) || (req.Model != nil && *req.Model != "" && *req.Model != role.Model) || (req.Settings.Effort != "" && role.Effort != "" && req.Settings.Effort != role.Effort) {
		return errors.New("This team chat uses its assigned provider, model and reasoning effort")
	}
	req.Provider, req.Model, req.Settings.Effort = role.Provider, &role.Model, role.Effort
	if t.TeamRole == "review" || readOnlyWorker(t) {
		req.Settings.Mode = "ask"
		req.Settings.Plan = false
	}
	return nil
}

func (h *Harness) teamPreflight(ctx context.Context, caller string, f orchestration.Flags) error {
	snap, err := h.db.GetThreadState(caller)
	if err != nil {
		return err
	}
	t := snap.Thread
	if t.Team == nil {
		return nil
	}
	if t.TeamRole != "coordinator" || t.Archived {
		return errors.New("Only an active team coordinator can start workers")
	}
	if _, err = h.availableWorkspace(t.WorkspaceID); err != nil {
		return err
	}
	cfg := h.currentAppSettings()
	if !cfg.OrchestrationEnabled {
		return errors.New("Enable agent orchestration in Settings")
	}
	role, err := teamRole(t.Team, f["role"])
	if err != nil {
		return err
	}
	if t.Team.AdaptiveEffort && f["role"] == "implementation" && f["effort"] == "max" {
		team := *t.Team
		team.Implementation.Effort = "max"
		t.Team = &team
		role.Effort = "max"
	}
	if f["agent"] != role.Provider || f["model"] != role.Model || f["effort"] != role.Effort {
		return errors.New("Worker parameters conflict with the assigned team role")
	}
	if e := h.checkConfirmedModel(t); e != nil {
		return e
	}
	return h.checkTeamMembers(ctx, t, cfg, f["role"])
}

func (h *Harness) checkTeamMembers(ctx context.Context, t model.Thread, cfg AppSettings, names ...string) error {
	type providerCheck struct {
		provider Provider
		roles    []model.TeamRole
		catalog  ProviderCheck
		err      error
	}
	type assignment struct {
		name  string
		role  model.TeamRole
		check *providerCheck
	}
	var assignments []assignment
	checks := map[string]*providerCheck{}
	for _, name := range names {
		role, err := teamRole(t.Team, name)
		if err != nil {
			return err
		}
		check := checks[role.Provider]
		if check == nil {
			p, err := h.savedProvider(role.Provider)
			if err != nil || slices.Contains(cfg.DisabledAgents, role.Provider) {
				return fmt.Errorf("%s · %s: provider unavailable. Check Settings → Providers", name, role.Provider)
			}
			if _, err = h.agentExecutable(p); err != nil {
				return fmt.Errorf("%s · %s: %w", name, p.Name, err)
			}
			if err = h.checkChatTrust(p, t.Repo, threadWorkspace(t), cfg.AgentWorkspaceTrustEnabled); err != nil {
				return err
			}
			if p.Kind != "acp" && p.ExtraArgs == nil && cfg.AgentDefaultArgs[p.ID] != "" {
				p.ExtraArgs, err = cleanAgentArguments(p.Kind, cfg.AgentDefaultArgs[p.ID])
				if err != nil {
					return err
				}
			}
			check = &providerCheck{provider: p}
			checks[role.Provider] = check
		}
		if (t.Team.ReadOnly || name == "research") && name != "coordinator" && check.provider.Kind != "codex" && check.provider.Kind != "fake" {
			return errors.New("Read-only research requires Codex for workers and reviewers")
		}
		check.roles = append(check.roles, role)
		assignments = append(assignments, assignment{name, role, check})
	}
	var group sync.WaitGroup
	for _, check := range checks {
		group.Go(func() {
			check.catalog, check.err = h.checkedTeamCatalog(ctx, check.provider, threadWorkspace(t), check.roles)
		})
	}
	group.Wait()
	if err := ctx.Err(); err != nil {
		return err
	}
	for _, a := range assignments {
		if err := validateTeamCatalog(a.name, a.check.provider, a.role, a.check.catalog, a.check.err); err != nil {
			return err
		}
	}
	return nil
}

func validateTeamCatalog(name string, p Provider, role model.TeamRole, catalog ProviderCheck, err error) error {
	if err != nil {
		return fmt.Errorf("%s · %s: %w", name, p.Name, err)
	}
	if p.Kind == "fake" {
		return nil
	}
	if !catalog.OK || catalog.SignInRequired || catalog.PartialModels || catalog.CachedModels {
		return fmt.Errorf("%s · %s: cannot verify model access. %s", name, p.Name, catalog.Detail)
	}
	if !slices.Contains(catalog.Models, role.Model) {
		return fmt.Errorf("%s · %s: model %s unavailable", name, p.Name, role.Model)
	}
	efforts := catalog.EffortByModel[role.Model]
	if role.Effort != "" && !slices.Contains(efforts, role.Effort) && !slices.ContainsFunc(catalog.ModelOptions[role.Model].SupportedReasoningEfforts, func(o reasoningOption) bool { return o.Effort == role.Effort }) {
		return fmt.Errorf("%s · %s: unsupported reasoning effort %s", name, role.Model, role.Effort)
	}
	return nil
}

func (h *Harness) checkConfirmedModel(t model.Thread) error {
	if confirmed := h.db.ConfirmedModel(t.ID); confirmed != "" && confirmed != t.Model {
		return fmt.Errorf("Team model mismatch: expected %s, provider reported %s", t.Model, confirmed)
	}
	return nil
}

func (h *Harness) teamPrompt(t model.Thread, prompt string, begin bool) (string, error) {
	if t.Team == nil || t.TeamRole != "coordinator" {
		return prompt, nil
	}
	if err := h.checkConfirmedModel(t); err != nil {
		return "", err
	}
	if !begin {
		if strings.HasPrefix(prompt, "[Soviff mail · team_result] ") {
			return h.orchestration.TeamResultPrompt(t.ID, prompt)
		}
		return prompt, nil
	}
	run, err := h.orchestration.BeginTeamRun(t.ID, firstNonemptyText(prompt, "Inspect attached files"))
	if err != nil {
		return "", err
	}
	h.db.TerminalEvent("orchestration.updated", map[string]string{})
	team := t.Team
	review := "No independent review is configured."
	if team.Review != nil {
		review = "Soviff schedules independent review automatically. Do not start a reviewer or mark work accepted yourself. Soviff shows requested changes in the team panel and lets the user send them back for fixes."
	}
	if team.FinalReview {
		review = "Soviff runs one independent review of the integrated feature after all assignments succeed. Never dispatch a reviewer yourself."
	}
	placement := "Use one implementation assignment for the whole feature, including integration and tests. The same writer retains context across necessary stages. Put the broad verification plan in --checks on the final implementation assignment only. Do not copy full suites into individual stages."
	if !team.ReadOnly && !team.SeparateWorktrees && team.MaxParallel > 1 {
		if p, e := h.savedProvider(team.Implementation.Provider); e == nil && (p.Kind == "codex" || p.Kind == "fake") {
			placement += " For independent investigation, dispatch --role research alongside the writer. Researchers have a read-only sandbox. Use --deps only for true prerequisites. Do not wait or poll."
		}
	}
	if team.AdaptiveEffort && !team.ReadOnly {
		review += " Implementation uses high effort. Add --complex only for exceptionally difficult work requiring max effort."
	}
	if team.ReadOnly {
		placement = "Research only. Workers share this workspace in parallel under a read-only sandbox. Do not edit files or delegate changes. If a change is needed, explain the limitation."
	} else if team.SeparateWorktrees {
		placement = "Soviff creates separate child worktrees. Never create your own checkouts. Report their branches without merging."
	}
	return fmt.Sprintf(`You coordinate a Soviff team. Run %[1]s already exists. Answer simple questions directly. Respect plan-only and read-only requests.
For changes or a delegated investigation, dispatch immediately using the user's request and source paths. Leave codebase exploration and test planning to the worker. Do not implement, use native subagents, invent file limits or require extra approvals.
%[2]s Limit: %[3]d workers. %[4]s
"$SOVIFF_CLI_COMMAND" orchestration worker-start --run %[1]s --role implementation --task-title "<short title in user's language>" --spec "<self-contained requirements and constraints>"
Use --spec-file for multiline text. Add --deps "<taskId>" only if needed. For an existing task use --task "<taskId>" instead of a spec. Omit agent, model, effort and worktree. Assign all planned tasks now. A queued receipt is success. Never retry a failed or uncertain launch. For recovery keep the original task IDs and queue. Never clone tasks, mark a failed task complete or replace a declined action. Direct the user to the original worker to clarify or the team panel to link a completed replacement. End your turn after dispatch. Wait for the combined results before summarizing verified evidence and limitations in the user's language.

=== USER REQUEST ===
%[5]s`, run, placement, team.MaxParallel, review, prompt), nil
}

func firstNonemptyText(s, fallback string) string {
	if strings.TrimSpace(s) == "" {
		return fallback
	}
	return s
}

func (h *Harness) teamFingerprint(workspace string) (string, error) {
	ws, err := h.availableWorkspace(workspace)
	if err != nil {
		return "", err
	}
	p, err := h.db.Project(ws.ProjectID)
	if err != nil {
		return "", err
	}
	if p.Kind == "git" {
		tree, err := snapshotTree(ws.Path)
		if err != nil {
			return "", err
		}
		state, err := readCheckout(ws.Path, true)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("%s:%s:%s", state.Head, state.IndexTree, tree), nil
	}
	hash := sha256.New()
	err = filepath.WalkDir(ws.Path, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if e := h.ctx.Err(); e != nil {
			return e
		}
		if d.IsDir() {
			if path != ws.Path && d.Name() == ".git" {
				return filepath.SkipDir
			}
			return nil
		}
		info, e := d.Info()
		if e != nil {
			return e
		}
		fmt.Fprintf(hash, "%q %d %d\n", path, info.Mode(), info.Size())
		if info.Mode()&os.ModeSymlink != 0 {
			target, e := os.Readlink(path)
			if e == nil {
				fmt.Fprintf(hash, "%q\n", target)
			}
			return e
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		f, e := os.Open(path)
		if e != nil {
			return e
		}
		defer f.Close()
		_, e = io.Copy(hash, f)
		return e
	})
	return fmt.Sprintf("%x", hash.Sum(nil)), err
}
