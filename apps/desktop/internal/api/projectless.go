package api

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestrator"
)

func (h *Harness) projectlessSourceLocked(id string) (Thread, error) {
	if h.db == nil || h.store == nil || h.closed {
		return Thread{}, errors.New("Thread store is unavailable")
	}
	snap, err := h.db.GetThreadState(id)
	if err != nil || !snap.Thread.IsProjectless() || snap.Thread.Archived {
		return Thread{}, errors.New("Chat is unavailable")
	}
	if h.active[id] != nil || orchestrator.IsActiveStatus(snap.Thread.Status) || len(snap.Queue) > 0 {
		return Thread{}, errors.New("Conversation changed or is still running")
	}
	return snap.Thread, nil
}

func scratchFileName(name string) bool {
	return filepath.IsLocal(name) && !strings.HasPrefix(name, ".") && !strings.ContainsAny(name, "/\\:")
}

func (h *Harness) projectlessFiles(id string) ([]string, error) {
	h.mu.Lock()
	_, err := h.projectlessSourceLocked(id)
	h.mu.Unlock()
	if err != nil {
		return nil, err
	}
	dir, err := ensureChatScratchDir(h.store.Dir, id)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	files := []string{}
	for _, e := range entries {
		if scratchFileName(e.Name()) && e.Type().IsRegular() {
			files = append(files, e.Name())
		}
	}
	return files, nil
}

func copyScratchFile(src, dst *os.Root, name string) (func(), error) {
	if !scratchFileName(name) {
		return nil, errors.New("Invalid file name")
	}
	info, err := src.Lstat(name)
	if err != nil || !info.Mode().IsRegular() {
		return nil, errors.New("File is unavailable")
	}
	input, err := src.Open(name)
	if err != nil {
		return nil, err
	}
	defer input.Close()
	if opened, err := input.Stat(); err != nil || !os.SameFile(info, opened) {
		return nil, errors.New("File is unavailable")
	}
	out, err := dst.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if errors.Is(err, os.ErrExist) {
		return nil, errors.New("A selected file already exists in the project. Deselect it to continue.")
	}
	if err != nil {
		return nil, err
	}
	created, err := out.Stat()
	if err != nil {
		out.Close()
		return nil, err
	}
	rollback := func() {
		if current, e := dst.Lstat(name); e == nil && os.SameFile(created, current) {
			_ = dst.Remove(name)
		}
	}
	_, err = io.Copy(out, input)
	if err = errors.Join(err, out.Close()); err != nil {
		rollback()
		return nil, err
	}
	return rollback, nil
}

func (h *Harness) continueInProject(req Request) (Thread, error) {
	h.mu.Lock()
	source, err := h.projectlessSourceLocked(req.ID)
	if err != nil {
		h.mu.Unlock()
		return Thread{}, err
	}
	ws, err := h.availableWorkspace(req.WorkspaceID)
	if err != nil {
		h.mu.Unlock()
		return Thread{}, err
	}
	if _, busy := h.gitWrites.Load(ws.Path); busy {
		h.mu.Unlock()
		return Thread{}, errors.New("A Git operation is already in progress in this checkout")
	}
	h.wg.Add(1)
	defer h.wg.Done()
	h.mu.Unlock()

	var undo []func()
	if len(req.Paths) > 0 {
		dir, err := ensureChatScratchDir(h.store.Dir, source.ID)
		if err != nil {
			return Thread{}, err
		}
		src, err := os.OpenRoot(dir)
		if err != nil {
			return Thread{}, err
		}
		defer src.Close()
		dst, err := os.OpenRoot(ws.Path)
		if err != nil {
			return Thread{}, err
		}
		defer dst.Close()
		defer func() {
			for _, remove := range undo {
				remove()
			}
		}()
		for _, name := range req.Paths {
			remove, err := copyScratchFile(src, dst, name)
			if err != nil {
				return Thread{}, err
			}
			undo = append(undo, remove)
		}
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	current, err := h.projectlessSourceLocked(source.ID)
	if err != nil || !current.UpdatedAt.Equal(source.UpdatedAt) {
		return Thread{}, errors.New("Conversation changed or is still running")
	}
	latest, err := h.availableWorkspace(ws.ID)
	if err != nil || latest.Path != ws.Path || latest.ProjectID != ws.ProjectID {
		return Thread{}, errors.New("Workspace is unavailable")
	}
	if _, busy := h.gitWrites.Load(ws.Path); busy {
		return Thread{}, errors.New("A Git operation is already in progress in this checkout")
	}
	project, err := h.db.Project(ws.ProjectID)
	if err != nil {
		return Thread{}, err
	}
	id, err := newID()
	if err != nil {
		return Thread{}, err
	}
	settings := model.TurnSettings{Mode: chatPermissionDefault(h.appSettingsLocked().ForSpace(project.SpaceID), source.Provider)}
	if p, ok := h.findProviderLocked(source.Provider); ok {
		if err := normalizeChatPermission(p.Kind, &settings); err != nil {
			return Thread{}, err
		}
	}
	target := Thread{ID: id, Repo: project.Path, WorkspaceID: ws.ID, WorkspacePath: ws.Path, Title: source.Title, Provider: source.Provider, Model: source.Model, Settings: settings}
	copied, err := h.db.CopyProjectlessChat(source, target)
	if err != nil {
		return Thread{}, err
	}
	undo = nil
	return copied, nil
}
