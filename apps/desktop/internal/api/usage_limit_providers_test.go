package api

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func TestUsageLimitFromEachAgentShowsOneLimitCard(t *testing.T) {
	codexText := "You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at 3:05 PM."
	for _, tc := range []struct {
		name string
		run  func(in provider.TurnInput, sink provider.Sink) error
	}{
		{"codex", func(in provider.TurnInput, sink provider.Sink) error {
			return errors.New("usage limit: " + codexText)
		}},
		{"claude", func(in provider.TurnInput, sink provider.Sink) error {
			return errors.New("You've hit your limit · resets 5pm (Europe/Moscow)")
		}},
		{"antigravity", func(in provider.TurnInput, sink provider.Sink) error {
			return errors.New("Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h45m28s.")
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d := repo(t)
			h := NewHarness(&Store{Dir: t.TempDir()})
			h.retryDelay = time.Millisecond
			defer h.Close()
			p := installScriptAgent(t, h, func(_ context.Context, _ provider.SessionConfig, in provider.TurnInput, sink provider.Sink) error {
				return tc.run(in, sink)
			})
			started, err := h.SendThread(ThreadSendRequest{Repo: d, Provider: p.ID, Prompt: "hello"})
			if err != nil {
				t.Fatal(err)
			}
			done := waitThread(t, h, started.Thread.ID)
			var errorsShown []model.ErrorPayload
			for _, it := range done.Items {
				var ep model.ErrorPayload
				if it.Kind == model.ItemError && json.Unmarshal(it.Payload, &ep) == nil {
					errorsShown = append(errorsShown, ep)
				}
			}
			if len(errorsShown) != 1 || errorsShown[0].Code != "usage_limit" || errorsShown[0].ResetAt == "" {
				t.Fatalf("errors = %+v thread = %+v", errorsShown, done.Thread)
			}
			deadline := time.Now().Add(3 * time.Second)
			for done.Thread.UsageLimitResetAt == "" && time.Now().Before(deadline) {
				time.Sleep(10 * time.Millisecond)
				if done, err = h.GetThread(started.Thread.ID); err != nil {
					t.Fatal(err)
				}
			}
			if done.Thread.UsageLimitResetAt == "" {
				t.Fatalf("thread has no reset time: %+v", done.Thread)
			}
		})
	}
}
