//go:build !windows

package tracker

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os/exec"
	"strings"
	"time"
)

type macOSKeychain struct{}

func (macOSKeychain) Save(ctx context.Context, service, account, secret string) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	_, err := exec.CommandContext(ctx, "/usr/bin/security", "add-generic-password", "-U", "-s", service, "-a", account, "-w", secret).Output()
	if err != nil {
		return errors.New("Account is unavailable in Keychain")
	}
	return nil
}

func (macOSKeychain) Load(ctx context.Context, service, account string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "/usr/bin/security", "find-generic-password", "-s", service, "-a", account, "-w").Output()
	if err != nil {
		return "", errors.New("Account is unavailable in Keychain")
	}
	return decodeKeychainSecret(strings.TrimRight(string(out), "\r\n")), nil
}

func decodeKeychainSecret(secret string) string {
	decoded, err := hex.DecodeString(secret)
	if err != nil || len(decoded) == 0 || decoded[0] != '{' || !json.Valid(decoded) {
		return secret
	}
	return string(decoded)
}

func (macOSKeychain) Has(ctx context.Context, service, account string) bool {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	return exec.CommandContext(ctx, "/usr/bin/security", "find-generic-password", "-s", service, "-a", account).Run() == nil
}

func (macOSKeychain) Delete(ctx context.Context, service, account string) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	err := exec.CommandContext(ctx, "/usr/bin/security", "delete-generic-password", "-s", service, "-a", account).Run()
	if err != nil {
		return errors.New("Account is unavailable in Keychain")
	}
	return nil
}

var DefaultSecretStore SecretStore = macOSKeychain{}
