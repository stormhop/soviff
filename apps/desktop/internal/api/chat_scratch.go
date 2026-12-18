package api

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const (
	chatScratchDirName = "chat-scratch"
	chatScratchEnvVar  = "SOVIFF_CHAT_SCRATCH_DIR"
)

var chatScratchFolderPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

func chatScratchRoot(stateDir string) string {
	if strings.TrimSpace(stateDir) == "" {
		return ""
	}
	return filepath.Join(stateDir, chatScratchDirName)
}

func chatScratchFolderName(threadID string) string {
	sum := sha256.Sum256([]byte(threadID))
	return hex.EncodeToString(sum[:])[:32]
}

func chatScratchDir(stateDir, threadID string) string {
	root := chatScratchRoot(stateDir)
	if root == "" || strings.TrimSpace(threadID) == "" {
		return ""
	}
	return filepath.Join(root, chatScratchFolderName(threadID))
}

func ensureChatScratchDir(stateDir, threadID string) (string, error) {
	dir := chatScratchDir(stateDir, threadID)
	if dir == "" {
		return "", errors.New("Chat scratch directory is unavailable")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

func removeChatScratchDir(stateDir, threadID string) {
	dir := chatScratchDir(stateDir, threadID)
	if dir == "" {
		return
	}
	_ = os.RemoveAll(dir)
}

func cleanupOrphanedChatScratch(stateDir string, activeThreadIDs map[string]bool) {
	root := chatScratchRoot(stateDir)
	if root == "" {
		return
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return
	}
	keep := make(map[string]bool, len(activeThreadIDs))
	for id := range activeThreadIDs {
		if strings.TrimSpace(id) != "" {
			keep[chatScratchFolderName(id)] = true
		}
	}
	for _, entry := range entries {
		name := entry.Name()
		if !entry.IsDir() || !chatScratchFolderPattern.MatchString(name) || keep[name] {
			continue
		}
		_ = os.RemoveAll(filepath.Join(root, name))
	}
}

func (h *Harness) gcChatScratch() {
	if h == nil || h.store == nil || h.store.Dir == "" || h.db == nil {
		return
	}
	list, err := h.db.ListThreads("", true)
	if err != nil {
		return
	}
	active := make(map[string]bool, len(list.Threads))
	for _, t := range list.Threads {
		active[t.ID] = true
	}
	cleanupOrphanedChatScratch(h.store.Dir, active)
}

func (h *Harness) ChatScratchDir(threadID string) (string, error) {
	if h == nil || h.store == nil || h.store.Dir == "" || h.db == nil {
		return "", errors.New("Chat scratch directory is unavailable")
	}
	if _, err := h.GetThread(threadID); err != nil {
		return "", err
	}
	return ensureChatScratchDir(h.store.Dir, threadID)
}
