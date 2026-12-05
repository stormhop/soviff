package api

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
)

var accountCheckSlots = make(chan struct{}, 4)

func (h *Harness) antigravityIdentity(ctx context.Context, p Provider, overrides []string, readKeychain bool) *provider.AccountIdentity {
	gemini := p.Env["GEMINI_HOME"]
	home := p.Env["HOME"]
	forceFile := p.Env["AGY_CLI_FORCE_FILE_TOKEN_STORAGE"]
	for _, override := range overrides {
		key, value, _ := strings.Cut(override, "=")
		switch key {
		case "HOME":
			home = value
		case "GEMINI_HOME":
			gemini = value
		case "AGY_CLI_FORCE_FILE_TOKEN_STORAGE":
			forceFile = value
		}
	}
	if forceFile == "" {
		forceFile = os.Getenv("AGY_CLI_FORCE_FILE_TOKEN_STORAGE")
	}
	if len(overrides) == 0 && !strings.EqualFold(forceFile, "true") && forceFile != "1" {
		keychainCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		args := []string{"find-generic-password", "-s", "gemini", "-a", "antigravity"}
		if exec.CommandContext(keychainCtx, "/usr/bin/security", args...).Run() == nil {
			if !readKeychain {
				return nil
			}
			cmd := exec.CommandContext(keychainCtx, "/usr/bin/security", append(args, "-w")...)
			var output boundedProviderOutput
			cmd.Stdout = &output
			cmd.WaitDelay = time.Second
			if cmd.Run() == nil {
				return parseAntigravityIdentity(output.data)
			}
			return nil
		}
	}
	if gemini == "" {
		gemini = os.Getenv("GEMINI_HOME")
	}
	if gemini == "" {
		if home == "" {
			home, _ = os.UserHomeDir()
		}
		if home == "" {
			return nil
		}
		gemini = filepath.Join(home, ".gemini")
	}
	file, err := os.Open(filepath.Join(gemini, "antigravity-cli", "antigravity-oauth-token"))
	if err != nil {
		return nil
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > 64<<10 {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(file, (64<<10)+1))
	if err != nil {
		return nil
	}
	return parseAntigravityIdentity(data)
}

func parseAntigravityIdentity(data []byte) *provider.AccountIdentity {
	if len(data) > 64<<10 {
		return nil
	}
	value := strings.TrimSpace(string(data))
	if encoded, ok := strings.CutPrefix(value, "go-keyring-base64:"); ok {
		data, _ = base64.StdEncoding.DecodeString(encoded)
	} else if encoded, ok := strings.CutPrefix(value, "go-keyring-encoded:"); ok {
		data, _ = hex.DecodeString(encoded)
	}
	var login struct {
		IDToken string `json:"id_token"`
		Token   struct {
			IDToken string `json:"id_token"`
		} `json:"token"`
	}
	if json.Unmarshal(data, &login) != nil {
		return nil
	}
	idToken := login.IDToken
	if idToken == "" {
		idToken = login.Token.IDToken
	}
	parts := strings.Split(idToken, ".")
	if len(parts) != 3 {
		return nil
	}
	claims, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil
	}
	var account struct {
		Email    string `json:"email"`
		Issuer   string `json:"iss"`
		Verified bool   `json:"email_verified"`
	}
	if json.Unmarshal(claims, &account) != nil || !account.Verified || account.Email == "" ||
		(account.Issuer != "https://accounts.google.com" && account.Issuer != "accounts.google.com") {
		return nil
	}
	return &provider.AccountIdentity{Email: account.Email, Method: "google"}
}
