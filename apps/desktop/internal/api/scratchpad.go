package api

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

const scratchpadDirName = "scratchpad"

type scratchpadNoteResult struct {
	Path string `json:"path"`
}

type chatScratchResult struct {
	Path string `json:"path"`
}

func (a *API) ensureScratchpadDir() (string, error) {
	if a.Store == nil || strings.TrimSpace(a.Store.Dir) == "" {
		return "", errors.New("Scratchpad storage is unavailable")
	}
	dir := filepath.Join(a.Store.Dir, scratchpadDirName)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	if resolved, err := filepath.EvalSymlinks(dir); err == nil {
		dir = resolved
	}
	return dir, nil
}

func (a *API) openScratchpad() (model.Workspace, error) {
	if a.Harness == nil || a.Harness.DB() == nil {
		return model.Workspace{}, errors.New("Workspace store is unavailable")
	}
	dir, err := a.ensureScratchpadDir()
	if err != nil {
		return model.Workspace{}, err
	}
	return a.Harness.DB().EnsureScratchpad(dir, time.Now().UTC())
}

func sanitizeScratchpadNoteName(raw string) string {
	trimmed := strings.TrimSpace(filepath.Base(strings.ReplaceAll(raw, "\\", "/")))
	trimmed = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || r == '/' || r == ':' {
			return '-'
		}
		return r
	}, trimmed)
	trimmed = strings.Trim(trimmed, ". ")
	if trimmed == "" {
		return ""
	}
	if !strings.HasSuffix(strings.ToLower(trimmed), ".md") {
		trimmed += ".md"
	}
	return trimmed
}

func (a *API) createScratchpadNote(rawName string) (scratchpadNoteResult, error) {
	w, err := a.openScratchpad()
	if err != nil {
		return scratchpadNoteResult{}, err
	}
	root, err := os.OpenRoot(w.Path)
	if err != nil {
		return scratchpadNoteResult{}, err
	}
	defer root.Close()
	if preferred := sanitizeScratchpadNoteName(rawName); preferred != "" {
		f, err := root.OpenFile(preferred, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err == nil {
			_ = f.Close()
			return scratchpadNoteResult{Path: preferred}, nil
		}
		if !os.IsExist(err) {
			return scratchpadNoteResult{}, err
		}
	}
	for i := 1; i <= 1000; i++ {
		name := "note.md"
		if i > 1 {
			name = fmt.Sprintf("note-%d.md", i)
		}
		f, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err == nil {
			_ = f.Close()
			return scratchpadNoteResult{Path: name}, nil
		}
		if !os.IsExist(err) {
			return scratchpadNoteResult{}, err
		}
	}
	return scratchpadNoteResult{}, errors.New("Could not create a new scratchpad note")
}

func (a *API) chatScratch(threadID string) (chatScratchResult, error) {
	if a.Harness == nil {
		return chatScratchResult{}, errors.New("Agent harness is unavailable")
	}
	dir, err := a.Harness.ChatScratchDir(threadID)
	if err != nil {
		return chatScratchResult{}, err
	}
	return chatScratchResult{Path: dir}, nil
}
