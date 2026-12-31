package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"path/filepath"
	"slices"
	"strings"
)

var errAgentFolderTrustRequired = errors.New("Trust this folder before starting an agent.")

func (h *Harness) preTrustAgentFolder(root string, enabled bool) (bool, error) {
	if !enabled {
		return false, nil
	}
	project, err := h.db.ProjectAtPath(root)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err == nil && project.Task != nil {
		members, err := h.db.TaskWorkspaces(project.ID)
		if err != nil {
			return false, err
		}
		for _, w := range members {
			p, err := h.db.Project(w.ProjectID)
			if err != nil || p.AgentTrust != "" && p.AgentTrust != "trusted" {
				return false, err
			}
		}
		return true, nil
	}
	return err == nil && (project.AgentTrust == "" || project.AgentTrust == "trusted"), err
}

func agentFolderTrustKey(path string) (string, error) {
	path, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", err
	}
	return "agent-folder-trust/" + path, nil
}

func (h *Harness) checkChatTrust(p Provider, root, cwd string, enabled bool) error {
	if p.Kind != "codex" && p.Kind != "claude" && !isAntigravity(p) {
		return nil
	}
	if trusted, err := h.preTrustAgentFolder(root, enabled); trusted || err != nil {
		return err
	}
	if cwd == "" {
		return errAgentFolderTrustRequired
	}
	key, err := agentFolderTrustKey(cwd)
	if err != nil {
		return err
	}
	value, _, err := h.db.GetSetting(key)
	if err != nil || value == "trusted" {
		return err
	}
	return errAgentFolderTrustRequired
}

func antigravityFolderTrustArgs(args []string, cwd string) ([]string, error) {
	acp := slices.Index(args, "acp")
	if acp < 0 || slices.ContainsFunc(args[:acp], func(arg string) bool {
		return arg == "--settings" || strings.HasPrefix(arg, "--settings=")
	}) {
		return args, nil
	}
	path, err := filepath.EvalSymlinks(cwd)
	if err != nil {
		return nil, err
	}
	settings, err := json.Marshal(map[string][]string{"trustedWorkspaces": {path}})
	if err != nil {
		return nil, err
	}
	return slices.Insert(args, acp, "--settings", string(settings)), nil
}

func (h *Harness) trustAgentFolder(req Request) error {
	w, err := h.availableWorkspace(req.WorkspaceID)
	if err != nil {
		return err
	}
	if w.Path != req.Path {
		return errors.New("The workspace folder changed. Review it again before trusting it.")
	}
	key, err := agentFolderTrustKey(w.Path)
	if err != nil {
		return err
	}
	return h.db.SetSetting(key, "trusted")
}
