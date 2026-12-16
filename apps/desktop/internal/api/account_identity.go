package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/provider"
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
	if runtime.GOOS == "darwin" && len(overrides) == 0 && !strings.EqualFold(forceFile, "true") && forceFile != "1" {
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
				return h.antigravityLoginInfo(ctx, output.data, readKeychain)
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
	if err != nil || !info.Mode().IsRegular() || info.Size() > 64<<10 || runtime.GOOS == "windows" && !privateCredential(file.Name(), info) {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(file, (64<<10)+1))
	if err != nil {
		return nil
	}
	return h.antigravityLoginInfo(ctx, data, readKeychain)
}

type antigravityGrant struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	IDToken      string `json:"id_token"`
}

func readAntigravityGrant(data []byte) antigravityGrant {
	if len(data) > 64<<10 {
		return antigravityGrant{}
	}
	var stored struct {
		antigravityGrant
		Token *antigravityGrant `json:"token"`
	}
	if json.Unmarshal(decodeAntigravityKeychainContents(data), &stored) != nil {
		return antigravityGrant{}
	}
	if stored.Token == nil {
		return stored.antigravityGrant
	}
	if stored.IDToken != "" {
		stored.Token.IDToken = stored.IDToken
	}
	return *stored.Token
}

func (g antigravityGrant) usable() bool {
	return strings.TrimSpace(g.AccessToken) != "" || g.identity() != nil
}

func parseAntigravityIdentity(data []byte) *provider.AccountIdentity {
	return readAntigravityGrant(data).identity()
}

func (g antigravityGrant) identity() *provider.AccountIdentity {
	idToken := g.IDToken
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
		Subject  string `json:"sub"`
		Issuer   string `json:"iss"`
		Verified bool   `json:"email_verified"`
	}
	if json.Unmarshal(claims, &account) != nil || account.Subject == "" ||
		(account.Issuer != "https://accounts.google.com" && account.Issuer != "accounts.google.com") {
		return nil
	}
	identity := &provider.AccountIdentity{Subject: account.Subject, Method: "google"}
	if account.Verified {
		identity.Email = account.Email
	}
	return identity
}

func (h *Harness) antigravityLoginInfo(ctx context.Context, data []byte, identify bool) *provider.AccountIdentity {
	grant := readAntigravityGrant(data)
	if identity := grant.identity(); identity != nil {
		return identity
	}
	if !grant.usable() {
		return nil
	}
	if identify {
		if identity, err := grant.googleIdentity(ctx, h.antigravityUserInfoTransport); err == nil {
			return identity
		}
	}
	return &provider.AccountIdentity{Method: "google"}
}

var errAntigravityLoginRejected = errors.New("Google rejected the current Antigravity login. Sign in again.")

func (g antigravityGrant) googleIdentity(ctx context.Context, transport http.RoundTripper) (*provider.AccountIdentity, error) {
	if identity := g.identity(); identity != nil {
		return identity, nil
	}
	if !g.usable() {
		return nil, errors.New("The Google sign-in returned an invalid Antigravity account")
	}
	const unconfirmed = "Could not confirm the Google account for this Antigravity login."
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://openidconnect.googleapis.com/v1/userinfo", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+g.AccessToken)
	client := http.Client{Timeout: 10 * time.Second, Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return nil, errors.New(unconfirmed)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		return nil, errAntigravityLoginRejected
	}
	if resp.StatusCode != http.StatusOK {
		return nil, errors.New(unconfirmed)
	}
	var claims struct {
		Subject  string `json:"sub"`
		Email    string `json:"email"`
		Verified bool   `json:"email_verified"`
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (16<<10)+1))
	if err != nil || len(data) > 16<<10 || json.Unmarshal(data, &claims) != nil || strings.TrimSpace(claims.Subject) == "" {
		return nil, errors.New(unconfirmed)
	}
	identity := &provider.AccountIdentity{Subject: claims.Subject, Method: "google"}
	if claims.Verified {
		identity.Email = claims.Email
	}
	return identity, nil
}
