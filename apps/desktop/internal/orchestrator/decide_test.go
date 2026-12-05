package orchestrator

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func baseThreadState(status model.ThreadStatus) ThreadState {
	return ThreadState{
		Thread: model.Thread{
			ID:       "t1",
			Repo:     "/repo/demo",
			Provider: "codex",
			Model:    "gpt-5",
			Status:   status,
			Settings: model.TurnSettings{Mode: "auto"},
		},
	}
}

func TestDecideStatusTransitions(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)

	tests := []struct {
		name           string
		state          func() ThreadState
		cmd            Command
		wantStatus     model.ThreadStatus
		wantErr        error
		wantEventTypes []model.EventType
		wantEffects    []EffectKind
	}{
		{
			name:  "idle to running on send",
			state: func() ThreadState { return baseThreadState(model.ThreadIdle) },
			cmd: CmdSend{
				Now:        now,
				TurnID:     "turn-1",
				UserItemID: "item-1",
				Provider:   "codex",
				Model:      "gpt-5",
				Prompt:     "Fix bug",
				Settings:   model.TurnSettings{Mode: "auto"},
			},
			wantStatus: model.ThreadRunning,
			wantEventTypes: []model.EventType{
				model.EventThreadStatus,
				model.EventTurnStarted,
				model.EventItemStarted,
				model.EventItemCompleted,
			},
			wantEffects: []EffectKind{EffectCheckpoint, EffectRunTurn},
		},
		{
			name: "send blocked by git write lock",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadIdle)
				s.GitWriteLocked = true
				return s
			},
			cmd:        CmdSend{Now: now, TurnID: "turn-1", Prompt: "Fix bug"},
			wantStatus: model.ThreadIdle,
			wantErr:    ErrGitWriteInProgress,
		},
		{
			name: "send blocked by another running thread in same workspace",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadCompleted)
				s.WorkspaceBusyBy = "other-thread"
				return s
			},
			cmd:        CmdSend{Now: now, TurnID: "turn-2", Prompt: "Fix bug"},
			wantStatus: model.ThreadCompleted,
			wantErr:    ErrWorkspaceBusy,
		},
		{
			name: "send while running enqueues persistently",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadRunning)
				s.ActiveTurn = &model.Turn{ID: "turn-1", ThreadID: "t1", Index: 1, Status: "running", StartedAt: now}
				s.WorkspaceBusyBy = "t1"
				return s
			},
			cmd:            CmdSend{Now: now, QueueID: "q-1", Prompt: "Follow up"},
			wantStatus:     model.ThreadRunning,
			wantEventTypes: []model.EventType{model.EventQueueUpdated},
		},
		{
			name: "running to waiting_approval on approval requested",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadRunning)
				s.ActiveTurn = &model.Turn{ID: "turn-1", ThreadID: "t1", Index: 1, Status: "running", StartedAt: now}
				return s
			},
			cmd: CmdApprovalRequested{
				Now:      now,
				Approval: model.Approval{ID: "app-1", TurnID: "turn-1", Kind: "command", Summary: "go test"},
			},
			wantStatus:     model.ThreadWaitingApproval,
			wantEventTypes: []model.EventType{model.EventApprovalRequested, model.EventThreadStatus},
			wantEffects:    []EffectKind{EffectNotify},
		},
		{
			name: "waiting_approval back to running when last approval resolved",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadWaitingApproval)
				s.ActiveTurn = &model.Turn{ID: "turn-1", ThreadID: "t1", Index: 1, Status: "running", StartedAt: now}
				s.PendingApprovals = 1
				return s
			},
			cmd:            CmdApprovalResolved{Now: now, ApprovalID: "app-1", Decision: "allow"},
			wantStatus:     model.ThreadRunning,
			wantEventTypes: []model.EventType{model.EventApprovalResolved, model.EventThreadStatus},
		},
		{
			name: "running to stopped on interrupt",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadRunning)
				s.ActiveTurn = &model.Turn{ID: "turn-1", ThreadID: "t1", Index: 1, Status: "running", StartedAt: now}
				return s
			},
			cmd:            CmdInterrupt{Now: now},
			wantStatus:     model.ThreadStopped,
			wantEventTypes: []model.EventType{model.EventThreadStatus},
			wantEffects:    []EffectKind{EffectCancelTurn},
		},
		{
			name:       "interrupt rejected when not running",
			state:      func() ThreadState { return baseThreadState(model.ThreadCompleted) },
			cmd:        CmdInterrupt{Now: now},
			wantStatus: model.ThreadCompleted,
			wantErr:    ErrNotRunning,
		},
		{
			name: "running to completed on turn finished",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadRunning)
				s.ActiveTurn = &model.Turn{ID: "turn-1", ThreadID: "t1", Index: 1, Status: "running", StartedAt: now}
				return s
			},
			cmd:            CmdTurnFinished{Now: now.Add(time.Minute), TurnID: "turn-1"},
			wantStatus:     model.ThreadCompleted,
			wantEventTypes: []model.EventType{model.EventTurnCompleted, model.EventThreadStatus},
			wantEffects:    []EffectKind{EffectCheckpoint, EffectNotify},
		},
		{
			name: "completed turn auto-starts next queued message",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadRunning)
				s.ActiveTurn = &model.Turn{ID: "turn-1", ThreadID: "t1", Index: 1, Status: "running", StartedAt: now}
				s.Queue = []model.QueuedMessage{{ID: "q-1", ThreadID: "t1", Prompt: "Next step"}}
				return s
			},
			cmd:        CmdTurnFinished{Now: now.Add(time.Minute), TurnID: "turn-1"},
			wantStatus: model.ThreadCompleted,
			wantEventTypes: []model.EventType{
				model.EventTurnCompleted,
				model.EventThreadStatus,
				model.EventQueueUpdated,
			},
			wantEffects: []EffectKind{EffectCheckpoint, EffectStartQueued},
		},
		{
			name: "failed turn records error item and does not drain queue",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadRunning)
				s.ActiveTurn = &model.Turn{ID: "turn-1", ThreadID: "t1", Index: 1, Status: "running", StartedAt: now}
				s.Queue = []model.QueuedMessage{{ID: "q-1", ThreadID: "t1", Prompt: "Next step"}}
				return s
			},
			cmd: CmdTurnFinished{
				Now:       now.Add(time.Minute),
				TurnID:    "turn-1",
				Err:       errors.New("429 usage_limit resets at 2026-12-01T13:00:00Z"),
				ErrorItem: "err-1",
			},
			wantStatus: model.ThreadFailed,
			wantEventTypes: []model.EventType{
				model.EventItemStarted,
				model.EventItemCompleted,
				model.EventTurnCompleted,
				model.EventThreadStatus,
			},
			wantEffects: []EffectKind{EffectCheckpoint, EffectNotify},
		},
		{
			name: "canceled turn becomes stopped",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadRunning)
				s.ActiveTurn = &model.Turn{ID: "turn-1", ThreadID: "t1", Index: 1, Status: "running", StartedAt: now}
				return s
			},
			cmd:            CmdTurnFinished{Now: now.Add(time.Minute), TurnID: "turn-1", Canceled: true},
			wantStatus:     model.ThreadStopped,
			wantEventTypes: []model.EventType{model.EventTurnCompleted, model.EventThreadStatus},
			wantEffects:    []EffectKind{EffectCheckpoint, EffectNotify},
		},
		{
			name: "paused to running on continue",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadPaused)
				s.CompletedTurns = 10
				return s
			},
			cmd:        CmdContinue{Now: now, TurnID: "turn-11", UserItemID: "item-11"},
			wantStatus: model.ThreadRunning,
			wantEventTypes: []model.EventType{
				model.EventThreadStatus,
				model.EventTurnStarted,
				model.EventItemStarted,
				model.EventItemCompleted,
			},
			wantEffects: []EffectKind{EffectCheckpoint, EffectRunTurn},
		},
		{
			name:       "continue rejected when not paused",
			state:      func() ThreadState { return baseThreadState(model.ThreadCompleted) },
			cmd:        CmdContinue{Now: now, TurnID: "turn-2"},
			wantStatus: model.ThreadCompleted,
			wantErr:    ErrNotPaused,
		},
		{
			name: "recover active thread transitions to stopped",
			state: func() ThreadState {
				s := baseThreadState(model.ThreadWaitingApproval)
				s.ActiveTurn = &model.Turn{ID: "turn-1", ThreadID: "t1", Index: 1, Status: "running", StartedAt: now}
				s.PendingApprovals = 1
				s.WorkspaceBusyBy = "t1"
				return s
			},
			cmd:            CmdRecover{Now: now},
			wantStatus:     model.ThreadStopped,
			wantEventTypes: []model.EventType{model.EventThreadStatus},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			dec := Decide(tc.state(), tc.cmd)
			if !errors.Is(dec.Err, tc.wantErr) {
				t.Fatalf("err = %v, want %v", dec.Err, tc.wantErr)
			}
			if dec.Next.Thread.Status != tc.wantStatus {
				t.Fatalf("status = %s, want %s", dec.Next.Thread.Status, tc.wantStatus)
			}
			if len(dec.Events) != len(tc.wantEventTypes) {
				t.Fatalf("events len = %d (%+v), want %d (%+v)", len(dec.Events), dec.Events, len(tc.wantEventTypes), tc.wantEventTypes)
			}
			for i, wantType := range tc.wantEventTypes {
				if dec.Events[i].Type != wantType {
					t.Fatalf("event[%d] = %s, want %s", i, dec.Events[i].Type, wantType)
				}
			}
			if len(dec.Effects) != len(tc.wantEffects) {
				t.Fatalf("effects len = %d (%+v), want %d (%+v)", len(dec.Effects), dec.Effects, len(tc.wantEffects), tc.wantEffects)
			}
			for i, wantEff := range tc.wantEffects {
				if dec.Effects[i].Kind != wantEff {
					t.Fatalf("effect[%d] = %s, want %s", i, dec.Effects[i].Kind, wantEff)
				}
			}
		})
	}
}

func TestDecideLongRunningTurnTracksUsageAndDrainsQueue(t *testing.T) {
	now := time.Now().UTC()
	state := baseThreadState(model.ThreadRunning)
	state.CompletedTurns = 100
	state.ActiveTurn = &model.Turn{ID: "turn", Status: "running", StartedAt: now.Add(-3 * time.Hour)}
	state.Queue = []model.QueuedMessage{{ID: "next", Prompt: "Continue"}}
	usage := model.Usage{CostKnown: true, CostUSD: 50}
	progress := Decide(state, CmdUsageUpdated{Now: now, TurnID: "turn", Usage: usage})
	if progress.Next.Thread.Status != model.ThreadRunning || progress.Next.Thread.Usage != usage ||
		len(progress.Events) != 1 || progress.Events[0].Type != model.EventUsageUpdated || len(progress.Effects) != 0 {
		t.Fatalf("unexpected usage update: %+v", progress)
	}
	done := Decide(progress.Next, CmdTurnFinished{Now: now, TurnID: "turn"})
	if done.Next.Thread.Status != model.ThreadCompleted || len(done.Next.Queue) != 0 {
		t.Fatalf("unexpected completion: %+v", done)
	}
}

func TestClassifyErrorAndRetry(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)

	quota := ClassifyError(errors.New("429 Too Many Requests; retry-after: 120s"), now)
	if quota.Code != "usage_limit" || quota.Transient || quota.ResetAt != "2026-12-01T12:02:00Z" {
		t.Fatalf("unexpected quota classification: %+v", quota)
	}

	quotaISO := ClassifyError(errors.New("usage_limit reached, resets at 2026-12-01T15:30:00Z"), now)
	if quotaISO.Code != "usage_limit" || quotaISO.ResetAt != "2026-12-01T15:30:00Z" {
		t.Fatalf("unexpected ISO quota classification: %+v", quotaISO)
	}

	transient := ClassifyError(errors.New("503 service unavailable"), now)
	if transient.Code != "transient" || !transient.Transient {
		t.Fatalf("unexpected transient classification: %+v", transient)
	}

	attempts := 0
	err := RunWithRetry(context.Background(), true, 2, time.Millisecond, func(attempt int) error {
		attempts++
		if attempt < 2 {
			return errors.New("503 service unavailable")
		}
		return nil
	}, nil)
	if err != nil || attempts != 3 {
		t.Fatalf("expected success on 3rd attempt, got err=%v attempts=%d", err, attempts)
	}

	quotaAttempts := 0
	err = RunWithRetry(context.Background(), true, 2, time.Millisecond, func(int) error {
		quotaAttempts++
		return errors.New("429 rate limit exceeded")
	}, nil)
	if err == nil || quotaAttempts != 1 {
		t.Fatalf("expected no retry on usage_limit, got err=%v attempts=%d", err, quotaAttempts)
	}

	partialAttempts := 0
	cause := errors.New("read tcp: connection reset by peer")
	err = RunWithRetry(context.Background(), true, 2, time.Millisecond, func(int) error {
		partialAttempts++
		return cause
	}, func() bool { return false })
	if err != cause || partialAttempts != 1 {
		t.Fatalf("expected the original error without retry after partial output, got err=%v attempts=%d", err, partialAttempts)
	}

	for _, msg := range []string{
		"dial tcp 127.0.0.1:443: connect: connection refused",
		"stream disconnected before completion: error sending request",
		"Anthropic stream ended before the response completed",
		"dial tcp: lookup api.example.com: no such host",
		"OpenAI returned HTTP 500: internal server error",
		"http2: server sent GOAWAY and closed the connection",
	} {
		if cls := ClassifyError(errors.New(msg), now); !cls.Transient {
			t.Fatalf("expected %q to be transient, got %+v", msg, cls)
		}
	}
}

func TestParseSlashCommand(t *testing.T) {
	fullCaps := model.ProviderCapabilities{Modes: []string{"plan", "auto"}, Compact: true}
	noPlanCaps := model.ProviderCapabilities{Modes: []string{"auto"}, Compact: false}

	res, err := ParseSlashCommand("/plan refactor auth", fullCaps, "")
	if err != nil || res.Action != SlashSend || res.ModeOverride != "plan" || res.Prompt != "refactor auth" {
		t.Fatalf("unexpected /plan result: %+v %v", res, err)
	}

	if _, err := ParseSlashCommand("/plan refactor auth", noPlanCaps, ""); err == nil {
		t.Fatal("expected error for unsupported /plan")
	}

	res, err = ParseSlashCommand("/compact", fullCaps, "")
	if err != nil || res.Action != SlashCompact {
		t.Fatalf("unexpected /compact result: %+v %v", res, err)
	}
	if _, err := ParseSlashCommand("/compact", noPlanCaps, ""); err == nil {
		t.Fatal("expected error for unsupported /compact")
	}

	res, err = ParseSlashCommand("/test focus api", fullCaps, "go test ./internal/...")
	if err != nil || res.Action != SlashSend || res.Command != "/test" {
		t.Fatalf("unexpected /test result: %+v %v", res, err)
	}

	res, err = ParseSlashCommand("/handoff claude continue fixing tests", fullCaps, "")
	if err != nil || res.Action != SlashHandoff || res.TargetProvider != "claude" || res.Prompt != "continue fixing tests" {
		t.Fatalf("unexpected /handoff result: %+v %v", res, err)
	}
}
