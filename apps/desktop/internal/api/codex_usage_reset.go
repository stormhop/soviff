package api

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/stormhop/hunklo/apps/desktop/internal/accounts"
	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
	"github.com/stormhop/hunklo/apps/desktop/internal/usage"
)

type codexUsageReset struct {
	Account        *string `json:"account"`
	CreditID       string  `json:"creditId"`
	AvailableCount int     `json:"availableCount"`
	IdempotencyKey string  `json:"idempotencyKey"`
	Retry          bool    `json:"retry"`
	NextExpiresAt  int64   `json:"nextExpiresAt"`
	BackendAccount string  `json:"backendAccount,omitempty"`
}

func codexResetAttemptKey(account string) string {
	return "codexUsageReset:" + account
}

func (h *Harness) codexResetAttempt(account string) (codexUsageReset, error) {
	raw, found, err := h.db.GetSetting(codexResetAttemptKey(account))
	var attempt codexUsageReset
	if err == nil && found && raw != "" {
		err = json.Unmarshal([]byte(raw), &attempt)
	}
	return attempt, err
}

func (h *Harness) codexUsageCLI(c accounts.Catalog) (string, []string, error) {
	configured, err := h.accountProvider("codex")
	if err != nil {
		return "", nil, err
	}
	path, err := h.agentExecutable(configured)
	if err != nil {
		return "", nil, err
	}
	env, _, err := c.Environment(h.store.Dir, "codex", h.providerCLIEnvironment(configured, path))
	return path, env, err
}

func (a *API) resetCodexUsage(ctx context.Context, r codexUsageReset) (any, error) {
	if r.Account == nil || !r.Retry && (uuid.Validate(r.IdempotencyKey) != nil || r.AvailableCount <= 0) {
		return nil, errors.New("Invalid Codex usage reset request")
	}
	h := a.Harness
	h.codexUsageMu.Lock()
	defer h.codexUsageMu.Unlock()
	h.accountsMu.Lock()
	defer h.accountsMu.Unlock()

	c, err := h.accountCatalog()
	if err != nil {
		return nil, err
	}
	if c.Active["codex"] != *r.Account {
		return nil, errors.New("The active Codex account changed. Reopen Usage and try again.")
	}
	if flow := h.accountSignIns["codex"]; flow != nil && flow.Phase == "waiting" && flow.AccountID == *r.Account {
		return nil, errors.New("Finish signing in to Codex before resetting usage")
	}
	path, env, err := h.codexUsageCLI(c)
	if err != nil {
		return nil, err
	}
	account := *r.Account
	attempt, err := h.codexResetAttempt(account)
	if err != nil {
		return nil, err
	}
	resuming := attempt.IdempotencyKey != ""
	usageKey := "codex:" + account
	switch {
	case r.Retry && attempt.IdempotencyKey == "":
		return nil, errors.New("There is no unfinished Codex reset to retry")
	case r.Retry:
		r = attempt
	case resuming:
		if r.IdempotencyKey != attempt.IdempotencyKey || r.CreditID != attempt.CreditID || r.AvailableCount != attempt.AvailableCount {
			return nil, errors.New("Retry the unfinished Codex reset before starting another")
		}
		r = attempt
	default:
		r.BackendAccount = ""
		_, _, credits, _ := h.limits.Snapshot(usageKey)
		if r.CreditID == "" && credits != nil {
			r.BackendAccount = credits.BackendAccount
		}
	}
	begin := func() error {
		if resuming {
			return nil
		}
		data, err := json.Marshal(r)
		if err != nil {
			return err
		}
		return h.db.SetSetting(codexResetAttemptKey(account), string(data))
	}
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	var outcome string
	var raw json.RawMessage
	var credits *usage.CodexResetCredits
	if r.BackendAccount != "" {
		backend := provider.NewCodexResetBackend(env)
		if backend == nil || backend.AccountKey() != r.BackendAccount {
			return nil, errors.New("The active Codex account changed. Reopen Usage and try again.")
		}
		if !resuming {
			credits, err = backend.Read(ctx)
			if err != nil {
				return nil, err
			}
			if credits.AvailableCount != r.AvailableCount || credits.NextExpiresAt != r.NextExpiresAt {
				outcome = "offerChanged"
			}
		}
		if outcome == "" {
			if err := begin(); err != nil {
				return nil, err
			}
			outcome, err = backend.Consume(ctx, r.IdempotencyKey)
			credits = nil
		}
		if err == nil {
			probeCtx, cancel := context.WithTimeout(ctx, 7*time.Second)
			raw, _ = provider.ProbeCodex(probeCtx, path, env)
			cancel()
		}
	} else {
		outcome, raw, err = provider.ResetCodexUsage(ctx, path, env, r.IdempotencyKey, r.CreditID, r.AvailableCount, resuming, begin)
	}
	if err != nil {
		if errors.Is(err, provider.ErrUnsupported) {
			if err := h.db.SetSetting(codexResetAttemptKey(account), ""); err != nil {
				return nil, err
			}
			return nil, errors.New("Update the Codex CLI to reset usage from Hunklo")
		}
		return nil, err
	}
	if err := h.db.SetSetting(codexResetAttemptKey(account), ""); err != nil {
		return nil, err
	}
	if raw != nil {
		if credits == nil {
			creditCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
			credits = provider.ReadCodexResetCredits(creditCtx, env, raw)
			cancel()
		}
		h.limits.PutCodex(usageKey, raw, credits)
	} else {
		h.limits.ClearCodexResetCredits(usageKey)
	}
	h.publishLimits(usageKey)
	return map[string]any{"outcome": outcome, "refreshed": raw != nil}, nil
}
