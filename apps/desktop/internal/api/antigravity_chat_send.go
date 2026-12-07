package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/stormhop/hunklo/apps/desktop/internal/accounts"
	"github.com/stormhop/hunklo/apps/desktop/internal/orchestrator"
)

func (h *Harness) prepareAntigravityChatSend(ctx context.Context, account string, env []string) error {
	config, err := h.readAntigravityChatAuth()
	if err != nil {
		return err
	}
	owned := isAntigravityOwnedHome(h.store.Dir, env)
	legacyHome := isAntigravityLegacyHome(h.store.Dir, account, env)
	switch config.Method {
	case "oauth-personal", "oauth-business":
		if legacyHome {
			return nil
		}
		if account != "" {
			if err := h.restoreSelectedAntigravityNativeLogin(ctx, account); err != nil {
				return err
			}
		}
		if owned {
			return h.prepareOwnedGoogleLogin(ctx, account, config, env)
		}
		return nil
	default:
		return nil
	}
}

func isAntigravityOwnedHome(root string, env []string) bool {
	marker, _ := envValue(env, antigravityOwnedHomeEnvKey)
	geminiHome, _ := envValue(env, "GEMINI_HOME")
	if marker != "1" || root == "" || geminiHome == "" {
		return false
	}
	expected := filepath.Join(root, "antigravity-agy-chat")
	expected, err := filepath.Abs(expected)
	if err != nil {
		return false
	}
	actual, err := filepath.Abs(geminiHome)
	if err != nil {
		return false
	}
	return filepath.Clean(actual) == filepath.Clean(expected)
}

func isAntigravityLegacyHome(root, account string, env []string) bool {
	if account == "" {
		return false
	}
	path, _, err := accounts.Path(root, "antigravity", account)
	if err != nil {
		return false
	}
	geminiHome, ok := envValue(env, "GEMINI_HOME")
	if !ok || geminiHome == "" {
		return false
	}
	expected, err := filepath.Abs(filepath.Join(path, ".gemini"))
	if err != nil {
		return false
	}
	actual, err := filepath.Abs(geminiHome)
	return err == nil && filepath.Clean(actual) == filepath.Clean(expected)
}

func (h *Harness) restoreSelectedAntigravityNativeLogin(ctx context.Context, accountID string) error {
	h.accountsMu.Lock()
	defer h.accountsMu.Unlock()
	catalog, err := h.accountCatalog()
	if err != nil {
		return err
	}
	if !hasAntigravityAccount(catalog, accountID) {
		return errors.New("The selected Antigravity account could not be restored")
	}
	if catalog.Active["antigravity"] != accountID {
		return errors.New("The selected Antigravity account changed before the chat started")
	}
	previousDefault := catalog.SystemDefault["antigravity"]
	rollback, err := h.selectAntigravityNativeAccount(ctx, &catalog, accountID)
	if err != nil {
		return errors.New("The selected Antigravity account could not be restored safely: " + err.Error())
	}
	if rollback == nil && previousDefault == catalog.SystemDefault["antigravity"] {
		return nil
	}
	if err := h.saveAccountCatalog(catalog); err != nil {
		if rollback != nil {
			return errors.Join(err, rollback())
		}
		return err
	}
	return nil
}

func hasAntigravityAccount(catalog accounts.Catalog, id string) bool {
	for _, account := range catalog.Accounts {
		if account.Provider == "antigravity" && account.ID == id {
			return true
		}
	}
	return false
}

func (h *Harness) prepareOwnedGoogleLogin(ctx context.Context, account string, config AntigravityChatAuthConfig, env []string) error {
	geminiHome, ok := envValue(env, "GEMINI_HOME")
	if !ok || !isAntigravityOwnedHome(h.store.Dir, env) {
		return errors.New("The Hunklo Antigravity home could not be verified")
	}
	var credential []byte
	if account != "" {
		path, _, err := accounts.Path(h.store.Dir, "antigravity", account)
		if err != nil {
			return errors.New("The selected Antigravity account is unavailable")
		}
		credential, err = os.ReadFile(filepath.Join(path, ".gemini", "antigravity-cli", "antigravity-oauth-token"))
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return fmt.Errorf("%w: The selected Antigravity account has no saved login", orchestrator.ErrAuthenticationRequired)
			}
			return errors.New("The selected Antigravity account has no saved login")
		}
	} else {
		current, err := h.antigravityNativeCredentialStore().Read(ctx)
		if err != nil {
			var invalid invalidAntigravityLoginError
			if errors.As(err, &invalid) {
				return orchestrator.ErrAuthenticationRequired
			}
			return err
		}
		credential = current.Contents
	}
	if !readAntigravityGrant(credential).usable() {
		return fmt.Errorf("%w: A valid Google login is required for this Antigravity chat", orchestrator.ErrAuthenticationRequired)
	}
	acpHome := filepath.Join(geminiHome, antigravityACPHome)
	if err := ensurePrivateDirectory(acpHome); err != nil {
		return errors.New("The Hunklo Antigravity home could not be prepared")
	}
	tokenDir := filepath.Join(geminiHome, "antigravity-cli")
	if err := ensurePrivateDirectory(tokenDir); err != nil {
		return errors.New("The Hunklo Antigravity home could not be prepared")
	}
	if err := atomicWritePrivateFile(filepath.Join(tokenDir, "antigravity-oauth-token"), credential); err != nil {
		return errors.New("The Google login could not be copied to the Hunklo Antigravity home")
	}
	return writeAntigravityACPSettings(acpHome, config, env)
}

func ensurePrivateDirectory(path string) error {
	return ensureDirectory(path, true)
}

func ensureDirectory(path string, private bool) error {
	if err := os.MkdirAll(path, 0700); err != nil {
		return err
	}
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return errors.New("Invalid Antigravity home directory")
	}
	if private {
		return os.Chmod(path, 0700)
	}
	return nil
}

func writeAntigravityACPSettings(home string, config AntigravityChatAuthConfig, env []string) error {
	path := filepath.Join(home, "settings.json")
	settings := map[string]json.RawMessage{}
	data, err := os.ReadFile(path)
	if err == nil {
		if json.Unmarshal(data, &settings) != nil || settings == nil {
			return errors.New("Antigravity ACP settings are invalid")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	auth := map[string]json.RawMessage{}
	if raw := settings["auth"]; len(raw) > 0 && json.Unmarshal(raw, &auth) != nil {
		return errors.New("Antigravity ACP authentication settings are invalid")
	}
	if auth == nil {
		auth = map[string]json.RawMessage{}
	}
	auth["type"], _ = json.Marshal(config.Method)
	settings["auth"], _ = json.Marshal(auth)
	if config.Method == "oauth-business" || config.Method == "agent-platform" {
		project := config.GCPProject
		if project == "" {
			project, _ = envValue(env, "GOOGLE_CLOUD_PROJECT")
		}
		location := config.GCPLocation
		if location == "" {
			location, _ = envValue(env, "GOOGLE_CLOUD_LOCATION")
		}
		if location == "" {
			location = "global"
		}
		if project != "" {
			gcp := map[string]json.RawMessage{}
			if raw := settings["gcp"]; len(raw) > 0 && json.Unmarshal(raw, &gcp) != nil {
				return errors.New("Antigravity ACP Google Cloud settings are invalid")
			}
			if gcp == nil {
				gcp = map[string]json.RawMessage{}
			}
			gcp["project"], _ = json.Marshal(project)
			gcp["location"], _ = json.Marshal(location)
			settings["gcp"], _ = json.Marshal(gcp)
		} else {
			delete(settings, "gcp")
		}
	} else {
		delete(settings, "gcp")
	}
	updated, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	if err := atomicWritePrivateFile(path, updated); err != nil {
		return errors.New("Antigravity ACP settings could not be saved")
	}
	return nil
}
