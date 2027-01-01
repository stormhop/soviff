package api

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"github.com/stormhop/soviff/apps/desktop/internal/remote"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

func (a *API) terminalScope(project, workspace string) bool {
	ws, err := a.Harness.DB().Workspace(workspace)
	if err != nil || project != store.ApplicationScope && (ws.ProjectID != project || ws.TaskID != "") || ws.IsArchived || ws.IsSleeping {
		return false
	}
	p, err := a.Harness.DB().Project(ws.ProjectID)
	if err != nil {
		return false
	}
	if ws.TaskID != "" {
		if _, err := a.Harness.DB().Project(ws.TaskID); err != nil {
			return false
		}
	}
	return p.Task == nil || project == store.ApplicationScope
}

func (a *API) RemoteTerminals(ctx context.Context, project string) ([]remote.TerminalRef, error) {
	if !a.hasTerminals() {
		return nil, nil
	}
	var list []pty.Info
	if err := a.terminals.Call(ctx, a.Store.Dir, "list", pty.Request{}, &list); err != nil {
		return nil, err
	}
	var result []remote.TerminalRef
	for _, info := range list {
		if info.Exited || info.Created <= 0 || info.WorkspaceID == "" || !a.terminalScope(project, info.WorkspaceID) {
			continue
		}
		name := info.Title
		if name == "" {
			name = info.ProcessTitle
		}
		key := contentHash([]byte(info.ID + ":" + strconv.FormatInt(info.Created, 10)))
		if project == store.ApplicationScope {
			w, err := a.Harness.DB().Workspace(info.WorkspaceID)
			if err != nil {
				continue
			}
			p, err := a.Harness.DB().Project(w.ProjectID)
			if err != nil {
				continue
			}
			name = p.DisplayName + " · " + name
		}
		result = append(result, remote.TerminalRef{ID: info.ID, Workspace: info.WorkspaceID, Created: info.Created, Key: key, Title: name})
	}
	return result, nil
}

func (a *API) TerminalInput(ctx context.Context, project string, t remote.TerminalRef, data []byte) error {
	if !a.terminalScope(project, t.Workspace) || !a.hasTerminals() {
		return errRemoteChanged
	}
	return a.terminals.Call(ctx, a.Store.Dir, "remote-input", pty.Request{Spec: pty.Spec{ID: t.ID, WorkspaceID: t.Workspace}, ExpectedCreated: t.Created, Data: string(data)}, nil)
}

func (a *API) TerminalOutput(ctx context.Context, project string, t remote.TerminalRef, since int64, emit func(int64, []byte) error) error {
	if !a.terminalScope(project, t.Workspace) || !a.hasTerminals() {
		return errRemoteChanged
	}
	client, err := a.terminals.Connect(ctx, a.Store.Dir)
	if err != nil {
		return err
	}
	q := url.Values{"id": {t.ID}, "workspace": {t.Workspace}, "created": {strconv.FormatInt(t.Created, 10)}, "since": {strconv.FormatInt(since, 10)}}
	req, err := http.NewRequestWithContext(ctx, "GET", "http://ptyd/remote-stream?"+q.Encode(), nil)
	if err != nil {
		return err
	}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errRemoteChanged
	}
	next := time.Now()
	for {
		end, data, err := pty.ReadFrame(res.Body)
		if err != nil {
			return err
		}
		if time.Now().After(next) {
			if !a.terminalScope(project, t.Workspace) {
				return errRemoteChanged
			}
			next = time.Now().Add(time.Second)
		}
		if err := emit(end, data); err != nil || len(data) == 0 {
			return err
		}
	}
}
