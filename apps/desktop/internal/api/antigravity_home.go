package api

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

const antigravityOwnedHomeEnvKey = "SOVIFF_ANTIGRAVITY_OWNED_HOME"
const antigravityACPHome = "antigravity-acp"

func antigravityMethodEnvironment(env []string, method string) []string {
	owned, _ := envValue(env, antigravityOwnedHomeEnvKey)
	if owned != "1" && method != "agent-platform" && method != "gemini-api-key" {
		return env
	}
	filtered := make([]string, 0, len(env))
	for _, entry := range env {
		key, _, _ := strings.Cut(entry, "=")
		switch key {
		case "GEMINI_API_KEY", "GOOGLE_GEMINI_BASE_URL":
			if method == "gemini-api-key" {
				filtered = append(filtered, entry)
			}
		case "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "GOOGLE_CLOUD_QUOTA_PROJECT", "CLOUDSDK_CORE_PROJECT":
			if method == "agent-platform" {
				filtered = append(filtered, entry)
			}
		case "AGY_ADC_AUTH", "AGY_ACCOUNT", "GCLOUD_PROJECT":
		default:
			if !strings.HasPrefix(key, "AGY_LLM_GATEWAY_") && !strings.HasPrefix(key, "AGY_ACP_") && !strings.HasPrefix(key, "GOOGLE_") {
				filtered = append(filtered, entry)
			}
		}
	}
	return filtered
}

func (h *Harness) antigravityOwnedHomeEnv() ([]string, error) {
	if h == nil || h.store == nil || h.store.Dir == "" {
		return nil, errors.New("Soviff data directory is unavailable")
	}
	home := filepath.Join(h.store.Dir, "antigravity-agy-chat")
	if err := os.MkdirAll(home, 0700); err != nil {
		return nil, err
	}
	info, err := os.Lstat(home)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, errors.New("Soviff Antigravity home is unavailable")
	}
	if err := os.Chmod(home, 0700); err != nil {
		return nil, err
	}
	return []string{"GEMINI_HOME=" + home, antigravityOwnedHomeEnvKey + "=1", "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true"}, nil
}

func antigravityHomeArgs(args, env []string) []string {
	owned := false
	for _, entry := range env {
		key, value, ok := strings.Cut(entry, "=")
		if ok && key == antigravityOwnedHomeEnvKey && value == "1" {
			owned = true
			break
		}
	}
	geminiHome, _ := envValue(env, "GEMINI_HOME")
	if !owned || geminiHome == "" {
		return args
	}
	terminator := len(args)
	for i, arg := range args {
		if arg == "--" {
			terminator = i
			break
		}
	}
	result := make([]string, 0, len(args)+4)
	for i := 0; i < terminator; i++ {
		arg := args[i]
		if isAntigravityHomeArg(arg, "--gemini-dir") || isAntigravityHomeArg(arg, "--app-data-dir") {
			if !strings.Contains(arg, "=") && i+1 < terminator {
				i++
			}
			continue
		}
		result = append(result, arg)
	}
	result = append(result, "--gemini-dir", geminiHome, "--app-data-dir", antigravityACPHome)
	return append(result, args[terminator:]...)
}

func isAntigravityHomeArg(value, flag string) bool {
	name, _, hasValue := strings.Cut(value, "=")
	if !hasValue {
		name = value
	}
	name = strings.ReplaceAll(name, "_", "-")
	return name == flag || name == "-"+strings.TrimPrefix(flag, "--")
}
