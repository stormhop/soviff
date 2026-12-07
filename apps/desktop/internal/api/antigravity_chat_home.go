package api

import (
	"context"

	"github.com/stormhop/hunklo/apps/desktop/internal/accounts"
)

const antigravityChatHome = "hunklo-chat"

func (h *Harness) antigravityGoogleLoginAvailable(ctx context.Context, p Provider) bool {
	catalog, err := h.accountCatalog()
	if err != nil {
		return false
	}
	env, _, err := catalog.Environment(h.store.Dir, "antigravity", nil)
	if err != nil {
		return false
	}
	health, err := h.checkAccount(ctx, p, env, false)
	return err == nil && health.OK
}

func (h *Harness) defaultAntigravityChatHome() (string, error) {
	config, err := h.readAntigravityChatAuth()
	if err != nil {
		return "", err
	}
	if config.Method != "oauth-personal" {
		return antigravityChatHome, nil
	}
	return "", nil
}

func (h *Harness) antigravityHomeEnvironment(c accounts.Catalog, home string) ([]string, string, error) {
	if home == "" {
		return nil, c.Active["antigravity"], nil
	}
	if home == antigravityChatHome {
		overrides, err := h.antigravityOwnedHomeEnv()
		return overrides, c.Active["antigravity"], err
	}
	c.Active["antigravity"] = home
	return c.Environment(h.store.Dir, "antigravity", nil)
}
