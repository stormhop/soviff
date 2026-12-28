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
	for _, path := range []string{chatScratchRoot(stateDir), dir} {
		if err := os.Mkdir(path, 0o700); err != nil && !os.IsExist(err) {
			return "", err
		}
		info, err := os.Lstat(path)
		if err != nil || !info.IsDir() {
			return "", errors.New("Chat scratch directory is unavailable")
		}
	}
	return dir, nil
}

func (h *Harness) projectlessFolder(id string, p Provider, autoTrust, consent bool) (string, error) {
	if h.store == nil {
		return "", errors.New("Chat scratch directory is unavailable")
	}
	dir, err := ensureChatScratchDir(h.store.Dir, id)
	if err != nil || autoTrust {
		return dir, err
	}
	err = h.checkChatTrust(p, "", dir, false)
	if consent && errors.Is(err, errAgentFolderTrustRequired) {
		key, err := agentFolderTrustKey(dir)
		if err != nil {
			return "", err
		}
		return dir, h.db.SetSetting(key, "trusted")
	}
	return dir, err
}

func (h *Harness) chatDirectory(t Thread) string {
	if t.IsProjectless() && h.store != nil {
		return chatScratchDir(h.store.Dir, t.ID)
	}
	return threadWorkspace(t)
}

func scratchRootAvailable(stateDir string) bool {
	info, err := os.Lstat(chatScratchRoot(stateDir))
	return err == nil && info.IsDir()
}

func removeChatScratchDir(stateDir, threadID string) {
	dir := chatScratchDir(stateDir, threadID)
	if dir != "" && scratchRootAvailable(stateDir) {
		_ = os.RemoveAll(dir)
	}
}

func cleanupOrphanedChatScratch(stateDir string, activeThreadIDs map[string]bool, entries []os.DirEntry) {
	if !scratchRootAvailable(stateDir) {
		return
	}
	root := chatScratchRoot(stateDir)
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
	if !scratchRootAvailable(h.store.Dir) {
		return
	}
	entries, err := os.ReadDir(chatScratchRoot(h.store.Dir))
	if err != nil || len(entries) == 0 {
		return
	}
	h.mu.Lock()
	active, err := h.db.ThreadIDs()
	h.mu.Unlock()
	if err == nil {
		cleanupOrphanedChatScratch(h.store.Dir, active, entries)
	}
}
