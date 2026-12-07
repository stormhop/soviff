package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/accounts"
	"github.com/stormhop/hunklo/apps/desktop/internal/tracker"
)

const (
	antigravityChatAuthKey   = "antigravityChatAuth"
	antigravityAPIKeyService = "dev.hunklo.app.antigravity"
	antigravityAPIKeyAccount = "chat-api-key"
)

type AntigravityChatAuthConfig struct {
	Method      string `json:"method"`
	GCPProject  string `json:"gcpProject,omitempty"`
	GCPLocation string `json:"gcpLocation,omitempty"`
}

type antigravityAuthDetection struct {
	GoogleAccount bool   `json:"googleAccount"`
	GeminiAPIKey  bool   `json:"geminiApiKey"`
	ADC           bool   `json:"adc"`
	Project       string `json:"project,omitempty"`
	Location      string `json:"location,omitempty"`
}

func normalizeAntigravityChatAuth(config AntigravityChatAuthConfig) (AntigravityChatAuthConfig, error) {
	config.Method = strings.TrimSpace(config.Method)
	config.GCPProject = strings.TrimSpace(config.GCPProject)
	config.GCPLocation = strings.TrimSpace(config.GCPLocation)
	if config.Method == "" {
		config.Method = "oauth-personal"
	}
	if len(config.GCPProject) > 255 || len(config.GCPLocation) > 255 || strings.ContainsAny(config.GCPProject+config.GCPLocation, "\r\n\x00") {
		return AntigravityChatAuthConfig{}, errors.New("Invalid Google Cloud project or location")
	}
	switch config.Method {
	case "oauth-personal", "gemini-api-key", "agent-platform":
	case "oauth-business":
		if config.GCPProject == "" || config.GCPLocation == "" {
			return AntigravityChatAuthConfig{}, errors.New("Google Enterprise requires a Google Cloud project and location")
		}
	default:
		return AntigravityChatAuthConfig{}, errors.New("Unknown Antigravity sign-in method")
	}
	return config, nil
}

func (h *Harness) readAntigravityChatAuth() (AntigravityChatAuthConfig, error) {
	config := AntigravityChatAuthConfig{Method: "oauth-personal"}
	if h.db == nil {
		return config, nil
	}
	raw, ok, err := h.db.GetSetting(antigravityChatAuthKey)
	if err != nil || !ok || raw == "" {
		return config, err
	}
	if err = json.Unmarshal([]byte(raw), &config); err != nil {
		return AntigravityChatAuthConfig{}, errors.New("Saved Antigravity sign-in settings are invalid")
	}
	return normalizeAntigravityChatAuth(config)
}

func (h *Harness) saveAntigravityChatAuth(config AntigravityChatAuthConfig) error {
	if h.db == nil {
		return errors.New("Workspace store unavailable")
	}
	config, err := normalizeAntigravityChatAuth(config)
	if err != nil {
		return err
	}
	raw, err := json.Marshal(config)
	if err != nil {
		return err
	}
	return h.db.SetAppSettings(antigravityChatAuthKey, string(raw))
}

func validateAntigravityAPIKey(ctx context.Context, key string, client *http.Client) error {
	if strings.TrimSpace(key) == "" || len(key) > 512 || strings.ContainsAny(key, "\r\n\x00") {
		return errors.New("Enter a valid Gemini API key")
	}
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", nil)
	if err != nil {
		return errors.New("Could not validate Gemini API key")
	}
	req.Header.Set("x-goog-api-key", strings.TrimSpace(key))
	resp, err := client.Do(req)
	if err != nil {
		return errors.New("Could not reach Google to validate the Gemini API key")
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64*1024))
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return errors.New("Google rejected the Gemini API key")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("Google could not validate the Gemini API key (HTTP %d)", resp.StatusCode)
	}
	return nil
}

func antigravityAPIKeyStatus(ctx context.Context, env []string) map[string]any {
	saved := tracker.DefaultSecretStore.Has(ctx, antigravityAPIKeyService, antigravityAPIKeyAccount)
	_, inEnvironment := envValue(env, "GEMINI_API_KEY")
	source := "none"
	if inEnvironment {
		source = "environment"
	}
	if saved {
		source = "keychain"
	}
	return map[string]any{"saved": saved, "source": source}
}

func envValue(env []string, name string) (string, bool) {
	prefix := name + "="
	for i := len(env) - 1; i >= 0; i-- {
		if strings.HasPrefix(env[i], prefix) {
			return strings.TrimPrefix(env[i], prefix), true
		}
	}
	return "", false
}

func setEnvValue(env []string, name, value string) []string {
	prefix := name + "="
	result := make([]string, 0, len(env)+1)
	for _, entry := range env {
		if !strings.HasPrefix(entry, prefix) {
			result = append(result, entry)
		}
	}
	return append(result, prefix+value)
}

func (h *Harness) antigravityAuthState(ctx context.Context, p Provider) (map[string]any, error) {
	config, err := h.readAntigravityChatAuth()
	if err != nil {
		return nil, err
	}
	baseEnv := h.providerCLIEnvironment(p, p.Binary)
	env := append([]string{}, baseEnv...)
	catalog, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	env, _, err = catalog.Environment(h.store.Dir, "antigravity", env)
	if err != nil {
		return nil, err
	}
	detection := detectAntigravityAuth(env)
	detection.GoogleAccount = h.antigravityIdentity(ctx, p, env, false) != nil
	if catalog.Active["antigravity"] == "" && !forceAntigravityFileStore() {
		detection.GoogleAccount = detection.GoogleAccount || antigravitySystemKeychainLogin(ctx)
	}
	if _, ok := envValue(env, "GEMINI_API_KEY"); ok {
		detection.GeminiAPIKey = true
	}
	if config.GCPProject != "" {
		detection.Project = config.GCPProject
	}
	if config.GCPLocation != "" {
		detection.Location = config.GCPLocation
	}
	keyStatus := antigravityAPIKeyStatus(ctx, env)
	if keyStatus["saved"] == true {
		detection.GeminiAPIKey = true
	}
	settings := h.appSettingsLocked()
	return map[string]any{
		"config":         config,
		"apiKey":         keyStatus,
		"detection":      detection,
		"terminalPolicy": map[string]string{"antigravityAccountSwitchRunningSessions": settings.AntigravityAccountSwitchRunningSessions},
	}, nil
}

func detectAntigravityAuth(env []string) antigravityAuthDetection {
	result := antigravityAuthDetection{Location: "global"}
	if path := antigravityADCCredentialsPath(env); path != "" {
		if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
			result.ADC = true
			if data, err := os.ReadFile(path); err == nil && len(data) <= 64*1024 {
				var project struct {
					ProjectID      string `json:"project_id"`
					QuotaProjectID string `json:"quota_project_id"`
				}
				if json.Unmarshal(data, &project) == nil {
					result.Project = project.QuotaProjectID
					if result.Project == "" {
						result.Project = project.ProjectID
					}
				}
			}
		}
	}
	if value, ok := envValue(env, "GOOGLE_CLOUD_PROJECT"); ok && value != "" {
		result.Project = value
	}
	if result.Project == "" {
		if value, ok := envValue(env, "CLOUDSDK_CORE_PROJECT"); ok && value != "" {
			result.Project = value
		} else {
			result.Project = antigravityGcloudProject(env)
		}
	}
	if value, ok := envValue(env, "GOOGLE_CLOUD_LOCATION"); ok && value != "" {
		result.Location = value
	}
	if _, ok := envValue(env, "GEMINI_API_KEY"); ok {
		result.GeminiAPIKey = true
	}
	return result
}

func antigravityGcloudProject(env []string) string {
	configDir, ok := envValue(env, "CLOUDSDK_CONFIG")
	if !ok || configDir == "" {
		configDir = os.Getenv("CLOUDSDK_CONFIG")
	}
	if configDir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return ""
		}
		configDir = filepath.Join(home, ".config", "gcloud")
	}
	active, _ := os.ReadFile(filepath.Join(configDir, "active_config"))
	name := strings.TrimSpace(string(active))
	if name == "" {
		name = "default"
	}
	data, err := os.ReadFile(filepath.Join(configDir, "configurations", "config_"+name))
	if err != nil || len(data) > 256*1024 {
		return ""
	}
	core := false
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			core = strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(line, "["), "]")) == "core"
			continue
		}
		if core {
			key, value, ok := strings.Cut(line, "=")
			if ok && strings.TrimSpace(key) == "project" {
				return strings.TrimSpace(value)
			}
		}
	}
	return ""
}

func antigravityADCCredentialsPath(env []string) string {
	if path, ok := envValue(env, "GOOGLE_APPLICATION_CREDENTIALS"); ok && path != "" {
		return path
	}
	configDir, ok := envValue(env, "CLOUDSDK_CONFIG")
	if !ok || configDir == "" {
		configDir = os.Getenv("CLOUDSDK_CONFIG")
	}
	if configDir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return ""
		}
		configDir = filepath.Join(home, ".config", "gcloud")
	}
	return filepath.Join(configDir, "application_default_credentials.json")
}

func antigravitySystemKeychainLogin(ctx context.Context) bool {
	if _, err := os.Stat("/usr/bin/security"); err != nil {
		return false
	}
	check, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	return exec.CommandContext(check, "/usr/bin/security", "find-generic-password", "-s", "gemini", "-a", "antigravity").Run() == nil
}

func (h *Harness) enrichAntigravityAccountEmails(ctx context.Context, p Provider, catalog *accounts.Catalog) {
	for i := range catalog.Accounts {
		if catalog.Accounts[i].Provider != "antigravity" {
			continue
		}
		isolated := *catalog
		isolated.Active = map[string]string{"antigravity": catalog.Accounts[i].ID}
		env, _, err := isolated.Environment(h.store.Dir, "antigravity", nil)
		if err != nil {
			continue
		}
		if identity := h.antigravityIdentity(ctx, p, env, false); identity != nil && identity.Subject != "" {
			catalog.Accounts[i].Email = identity.Email
			catalog.Accounts[i].Subject = identity.Subject
		}
	}
}

func (h *Harness) saveCurrentAntigravityAccount(ctx context.Context, catalog *accounts.Catalog, name string) (any, error) {
	credential, err := h.antigravityNativeCredentialStore().Read(ctx)
	if err != nil {
		return nil, err
	}
	if len(credential.Contents) == 0 {
		return nil, errors.New("Sign in to Antigravity before saving the current account")
	}
	identity, err := readAntigravityGrant(credential.Contents).googleIdentity(ctx, h.antigravityUserInfoTransport)
	if err != nil {
		return nil, err
	}
	p, ok := h.antigravityProvider()
	if !ok {
		return nil, errors.New("Antigravity is unavailable")
	}
	h.enrichAntigravityAccountEmails(ctx, p, catalog)
	account, added, err := backupAntigravityCredential(catalog, h.store.Dir, credential.Contents, identity)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(name) != "" {
		for i := range catalog.Accounts {
			if catalog.Accounts[i].ID == account.ID && catalog.Accounts[i].Provider == "antigravity" {
				catalog.Accounts[i].Name = strings.TrimSpace(name)
				account.Name = strings.TrimSpace(name)
				break
			}
		}
	}
	if catalog.SystemDefault == nil {
		catalog.SystemDefault = map[string]string{}
	}
	if catalog.SystemDefault["antigravity"] == "" {
		catalog.SystemDefault["antigravity"] = account.ID
	}
	if err = h.saveAccountCatalog(*catalog); err != nil {
		if added {
			path, _, _ := accounts.Path(h.store.Dir, "antigravity", account.ID)
			_ = os.RemoveAll(path)
			catalog.Accounts = slices.DeleteFunc(catalog.Accounts, func(candidate accounts.Account) bool {
				return candidate.ID == account.ID && candidate.Provider == "antigravity"
			})
		}
		return nil, err
	}
	return catalog, nil
}

func atomicWritePrivateFile(path string, data []byte) error {
	dir := filepath.Dir(path)
	file, err := os.CreateTemp(dir, ".hunklo-antigravity-*")
	if err != nil {
		return err
	}
	temp := file.Name()
	defer os.Remove(temp)
	if err = file.Chmod(fs.FileMode(0600)); err == nil {
		_, err = file.Write(data)
	}
	if err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(temp, path); err != nil {
		return err
	}
	return nil
}

func (h *Harness) antigravityChatEnvironment(ctx context.Context, _ Provider, env []string) ([]string, string, string, error) {
	config, err := h.readAntigravityChatAuth()
	if err != nil {
		return nil, "", "", err
	}
	config, err = normalizeAntigravityChatAuth(config)
	if err != nil {
		return nil, "", "", err
	}
	authMethod := ""
	missing := ""
	env = antigravityMethodEnvironment(env, config.Method)
	owned := isAntigravityOwnedHome(h.store.Dir, env)
	switch config.Method {
	case "oauth-personal":
		if owned {
			if err := h.prepareOwnedACPSettings(env, config); err != nil {
				return nil, "", "", err
			}
		}
	case "oauth-business":
		env = setEnvValue(env, "GOOGLE_CLOUD_PROJECT", config.GCPProject)
		env = setEnvValue(env, "GOOGLE_CLOUD_LOCATION", config.GCPLocation)
		if owned {
			if err := h.prepareOwnedACPSettings(env, config); err != nil {
				return nil, "", "", err
			}
		}
	case "gemini-api-key":
		key, saved := "", false
		if tracker.DefaultSecretStore.Has(ctx, antigravityAPIKeyService, antigravityAPIKeyAccount) {
			key, err = tracker.DefaultSecretStore.Load(ctx, antigravityAPIKeyService, antigravityAPIKeyAccount)
			saved = err == nil && key != ""
		}
		if saved {
			env = setEnvValue(env, "GEMINI_API_KEY", key)
		}
		if key, ok := envValue(env, "GEMINI_API_KEY"); !ok || strings.TrimSpace(key) == "" {
			missing = "No Gemini API key is configured. Add a key under Settings → Accounts → Antigravity."
		} else if owned {
			if err := h.prepareOwnedACPSettings(env, config); err != nil {
				return nil, "", "", err
			}
		} else {
			authMethod = config.Method
		}
	case "agent-platform":
		detection := detectAntigravityAuth(env)
		project := config.GCPProject
		if project == "" {
			project = detection.Project
		}
		location := config.GCPLocation
		if location == "" {
			location = detection.Location
		}
		if location == "" {
			location = "global"
		}
		if project != "" {
			env = setEnvValue(env, "GOOGLE_CLOUD_PROJECT", project)
		}
		env = setEnvValue(env, "GOOGLE_CLOUD_LOCATION", location)
		if _, ok := envValue(env, "GOOGLE_APPLICATION_CREDENTIALS"); !ok {
			if path := antigravityADCCredentialsPath(env); path != "" {
				if info, statErr := os.Stat(path); statErr == nil && info.Mode().IsRegular() {
					env = setEnvValue(env, "GOOGLE_APPLICATION_CREDENTIALS", path)
				}
			}
		}
		if !detectAntigravityAuth(env).ADC {
			missing = "Google Agent Platform needs Application Default Credentials. Run `gcloud auth application-default login` or choose another sign-in method."
		} else if project == "" {
			missing = "Google Agent Platform needs a Google Cloud project. Run `gcloud config set project <id>` or enter one in Settings."
		} else {
			env = setEnvValue(env, "AGY_ADC_AUTH", "1")
			if owned {
				if err := h.prepareOwnedACPSettings(env, config); err != nil {
					return nil, "", "", err
				}
			} else {
				authMethod = config.Method
			}
		}
	}
	return env, authMethod, missing, nil
}

func (h *Harness) prepareOwnedACPSettings(env []string, config AntigravityChatAuthConfig) error {
	geminiHome, ok := envValue(env, "GEMINI_HOME")
	if !ok || geminiHome == "" || !isAntigravityOwnedHome(h.store.Dir, env) {
		return errors.New("The Hunklo Antigravity home could not be resolved")
	}
	home := filepath.Join(geminiHome, antigravityACPHome)
	if err := ensurePrivateDirectory(home); err != nil {
		return errors.New("The Hunklo Antigravity ACP home could not be prepared")
	}
	return writeAntigravityACPSettings(home, config, env)
}

func antigravityAuthFingerprint(method string, env []string) string {
	values := []string{method}
	for _, name := range []string{"GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "AGY_ADC_AUTH"} {
		value, _ := envValue(env, name)
		values = append(values, name+"="+value)
	}
	if key, ok := envValue(env, "GEMINI_API_KEY"); ok {
		digest := sha256.Sum256([]byte(key))
		values = append(values, "GEMINI_API_KEY="+hex.EncodeToString(digest[:]))
	}
	if path, ok := envValue(env, "GOOGLE_APPLICATION_CREDENTIALS"); ok {
		values = append(values, "GOOGLE_APPLICATION_CREDENTIALS="+path)
		if info, err := os.Stat(path); err == nil {
			values = append(values, fmt.Sprintf("ADC=%d:%d", info.Size(), info.ModTime().UnixNano()))
		}
	}
	data, _ := json.Marshal(values)
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}
