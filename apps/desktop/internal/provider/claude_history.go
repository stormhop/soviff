package provider

import (
	"bufio"
	"encoding/json"
	"errors"
	"github.com/google/uuid"
	"io"
	"os"
	"path/filepath"
	"strings"
)

type claudeCursor struct {
	Session string `json:"session"`
	Entry   string `json:"entry"`
}

const ClaudePromptKey = "claude-prompt"
const ClaudeHistoryKey = "claude-transcript"

func ClaudeForkCursor(turns ProviderTurns, turn string) (string, error) {
	handle, err := turns.ProviderTurn(turn, ClaudeHistoryKey)
	if err != nil {
		return "", err
	}
	var cursor claudeCursor
	if json.Unmarshal([]byte(handle), &cursor) != nil || cursor.Session == "" || cursor.Entry == "" {
		return "", errors.New("Claude transcript position is unavailable")
	}
	return handle, nil
}

func claudeResumeArgs(handle string) ([]string, error) {
	if handle == "" {
		return nil, nil
	}
	if !strings.HasPrefix(handle, "{") {
		return []string{"--resume", handle}, nil
	}
	var cursor claudeCursor
	if json.Unmarshal([]byte(handle), &cursor) != nil || cursor.Session == "" || cursor.Entry == "" {
		return nil, errors.New("Invalid Claude transcript position")
	}
	return []string{"--resume", cursor.Session, "--fork-session", "--resume-session-at", cursor.Entry}, nil
}

func ClaudeRewindCursor(turns ProviderTurns, turn string) (string, error) {
	return ClaudeRewindCursorInDir(turns, turn, "")
}

func ClaudeRewindCursorInDir(turns ProviderTurns, turn, configDir string) (string, error) {
	handle, err := turns.ProviderTurn(turn, ClaudePromptKey)
	if err != nil {
		return "", err
	}
	var prompt claudeCursor
	if json.Unmarshal([]byte(handle), &prompt) != nil || uuid.Validate(prompt.Session) != nil || uuid.Validate(prompt.Entry) != nil {
		return "", errors.New("Claude prompt position is unavailable")
	}
	config := configDir
	if config == "" {
		config = os.Getenv("CLAUDE_CONFIG_DIR")
	}
	if config == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		config = filepath.Join(home, ".claude")
	}
	root, err := os.OpenRoot(filepath.Join(config, "projects"))
	if err != nil {
		return "", err
	}
	defer root.Close()
	dirs, err := os.ReadDir(root.Name())
	if err != nil {
		return "", err
	}
	for _, d := range dirs {
		if !d.IsDir() {
			continue
		}
		file, err := root.Open(filepath.Join(d.Name(), prompt.Session+".jsonl"))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		parent, found, err := claudePromptParent(file, prompt.Entry)
		file.Close()
		if err != nil {
			return "", err
		}
		if found {
			if parent == "" {
				return "", nil
			}
			result, err := json.Marshal(claudeCursor{Session: prompt.Session, Entry: parent})
			return string(result), err
		}
	}
	return "", errors.New("Cannot locate this prompt in the Claude transcript")
}

func claudePromptParent(r io.Reader, prompt string) (string, bool, error) {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 64*1024), 32*1024*1024)
	caveats := map[string]string{}
	for scanner.Scan() {
		var row struct {
			Type, UUID, ParentUUID string
			IsMeta                 bool
			Message                struct{ Content json.RawMessage }
		}
		if json.Unmarshal(scanner.Bytes(), &row) != nil || row.Type != "user" {
			continue
		}
		if row.UUID == prompt {
			parent := row.ParentUUID
			if before, ok := caveats[parent]; ok {
				parent = before
			}
			return parent, true, nil
		}
		if row.IsMeta {
			var text string
			if json.Unmarshal(row.Message.Content, &text) == nil && strings.HasPrefix(text, "<local-command-caveat>") {
				caveats[row.UUID] = row.ParentUUID
			}
		}
	}
	return "", false, scanner.Err()
}
