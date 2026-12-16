package accounts

import (
	"errors"
	"github.com/google/uuid"
	"github.com/stormhop/soviff/apps/desktop/internal/dirlink"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

type Account struct {
	ID             string `json:"id"`
	Provider       string `json:"provider"`
	Name           string `json:"name"`
	Email          string `json:"email,omitempty"`
	Subject        string `json:"subject,omitempty"`
	OrganizationID string `json:"organizationId,omitempty"`
	Organization   string `json:"organization,omitempty"`
}
type Catalog struct {
	Accounts      []Account         `json:"accounts"`
	Active        map[string]string `json:"active"`
	SystemDefault map[string]string `json:"systemDefault,omitempty"`
}

func Path(root, kind, id string) (string, string, error) {
	parent, key := "codex-homes", "CODEX_HOME"
	switch kind {
	case "claude":
		parent, key = "claude-profiles", "CLAUDE_CONFIG_DIR"
	case "antigravity":
		parent, key = "antigravity-homes", "HOME"
	case "codex":
	default:
		return "", "", errors.New("Unknown provider")
	}
	if _, err := uuid.Parse(id); err != nil {
		return "", "", errors.New("Invalid profile ID")
	}
	return filepath.Join(root, parent, id), key, nil
}
func (c *Catalog) Add(root, kind, name string, share bool) (Account, error) {
	a := Account{ID: uuid.NewString(), Provider: kind, Name: strings.TrimSpace(name)}
	if a.Name == "" {
		return Account{}, errors.New("Account name is required")
	}
	path, _, err := Path(root, kind, a.ID)
	if err != nil {
		return Account{}, err
	}
	if err = os.MkdirAll(path, 0700); err != nil {
		return Account{}, err
	}
	if kind == "codex" && share {
		err = ConfigureHistory(root, a.ID, true)
		if err != nil {
			os.Remove(path)
			return Account{}, err
		}
	}
	c.Accounts = append(c.Accounts, a)
	return a, nil
}
func (c Catalog) Environment(root, kind string, env []string) ([]string, string, error) {
	id := c.Active[kind]
	if id == "" {
		return env, "", nil
	}
	path, key, err := Path(root, kind, id)
	if err != nil {
		return nil, "", err
	}
	overrides := []string{key + "=" + path}
	if kind == "antigravity" {
		overrides = append(overrides, "GEMINI_HOME="+filepath.Join(path, ".gemini"), "XDG_CONFIG_HOME="+filepath.Join(path, ".config"), "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true")
	}
	result := append([]string{}, env...)
	for _, override := range overrides {
		name, _, _ := strings.Cut(override, "=")
		result = slices.DeleteFunc(result, func(v string) bool { return strings.HasPrefix(v, name+"=") })
		result = append(result, override)
	}
	return result, id, nil
}

func ConfigureHistory(root, id string, share bool) error {
	path, _, err := Path(root, "codex", id)
	if err != nil {
		return err
	}
	history := filepath.Join(path, "sessions")
	private := filepath.Join(path, "private-sessions")
	shared := filepath.Join(root, "codex-history", "sessions")
	target, err := os.Readlink(history)
	if err == nil {
		if target != shared {
			return errors.New("Unrecognized sessions link")
		}
		if share {
			return nil
		}
		if err = os.Remove(history); err != nil {
			return err
		}
		if _, err = os.Stat(private); err == nil {
			return os.Rename(private, history)
		}
		return os.MkdirAll(history, 0700)
	}
	if !share {
		return nil
	}
	if err = os.MkdirAll(shared, 0700); err != nil {
		return err
	}
	moved := false
	if info, e := os.Lstat(history); e == nil {
		if !info.IsDir() {
			return errors.New("Invalid sessions directory")
		}
		if _, e = os.Lstat(private); !os.IsNotExist(e) {
			return errors.New("Private sessions backup already exists")
		}
		if err = os.Rename(history, private); err != nil {
			return err
		}
		moved = true
	} else if !os.IsNotExist(e) {
		return e
	}
	if err = dirlink.Create(shared, history); err != nil && moved {
		if restore := os.Rename(private, history); restore != nil {
			return errors.Join(err, restore)
		}
	}
	return err
}
