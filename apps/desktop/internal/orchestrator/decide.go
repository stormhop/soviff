package orchestrator

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func Decide(state ThreadState, cmd Command) Decision {
	next := cloneState(state)
	switch c := cmd.(type) {
	case CmdSend:
		return decideSend(next, c)
	case CmdContinue:
		return decideContinue(next, c)
	case CmdInterrupt:
		return decideInterrupt(next, c)
	case CmdApprovalRequested:
		return decideApprovalRequested(next, c)
	case CmdApprovalResolved:
		return decideApprovalResolved(next, c)
	case CmdUsageUpdated:
		return decideUsageUpdated(next, c)
	case CmdTurnFinished:
		return decideTurnFinished(next, c)
	case CmdQueueRemove:
		return decideQueueRemove(next, c)
	case CmdRecover:
		return decideRecover(next, c)
	default:
		return Decision{Next: next}
	}
}

func cloneState(s ThreadState) ThreadState {
	cp := s
	if s.ActiveTurn != nil {
		t := *s.ActiveTurn
		cp.ActiveTurn = &t
	}
	cp.Queue = append([]model.QueuedMessage(nil), s.Queue...)
	return cp
}

func marshalRaw(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}

func normalizeTime(t time.Time) time.Time {
	if t.IsZero() {
		return time.Now().UTC()
	}
	return t.UTC()
}

func decideSend(state ThreadState, cmd CmdSend) Decision {
	now := normalizeTime(cmd.Now)
	trimmed := strings.TrimSpace(cmd.Prompt)
	hasImage := false
	for _, a := range cmd.Attachments {
		if a.Kind == "image" {
			hasImage = true
			break
		}
	}
	if (trimmed == "" && !hasImage) || model.TurnInputSize(cmd.Prompt, cmd.Attachments) > 64000 {
		return Decision{Next: state, Err: ErrEmptyPrompt}
	}

	if IsActiveStatus(state.Thread.Status) {
		qm := model.QueuedMessage{
			ID:          cmd.QueueID,
			ThreadID:    state.Thread.ID,
			Prompt:      cmd.Prompt,
			Provider:    cmd.Provider,
			Model:       cmd.ModelPtr,
			Attachments: append([]model.Attachment(nil), cmd.Attachments...),
			Settings:    cmd.Settings,
			State:       "waiting",
			CreatedAt:   now,
		}
		state.Queue = append(state.Queue, qm)
		return Decision{
			Next:   state,
			Queued: &qm,
			Events: []model.Event{
				{
					ThreadID: state.Thread.ID,
					Type:     model.EventQueueUpdated,
					Time:     now,
					Data:     marshalRaw(state.Queue),
				},
			},
		}
	}

	if state.GitWriteLocked {
		return Decision{Next: state, Err: ErrGitWriteInProgress}
	}
	if state.WorkspaceBusyBy != "" && state.WorkspaceBusyBy != state.Thread.ID {
		return Decision{Next: state, Err: ErrWorkspaceBusy}
	}

	return startTurnDecision(state, now, cmd.TurnID, cmd.UserItemID, cmd.Provider, cmd.Model, cmd.Prompt, cmd.Settings, cmd.Attachments)
}

func decideContinue(state ThreadState, cmd CmdContinue) Decision {
	now := normalizeTime(cmd.Now)
	if state.Thread.Status != model.ThreadPaused {
		return Decision{Next: state, Err: ErrNotPaused}
	}
	if state.GitWriteLocked {
		return Decision{Next: state, Err: ErrGitWriteInProgress}
	}
	if state.WorkspaceBusyBy != "" && state.WorkspaceBusyBy != state.Thread.ID {
		return Decision{Next: state, Err: ErrWorkspaceBusy}
	}
	settings := cmd.Settings
	if settings.Mode == "" {
		settings = state.Thread.Settings
	}
	prompt := strings.TrimSpace(cmd.Prompt)
	if prompt == "" {
		prompt = "Continue from where you paused."
	}
	return startTurnDecision(state, now, cmd.TurnID, cmd.UserItemID, state.Thread.Provider, state.Thread.Model, prompt, settings, nil)
}

func startTurnDecision(
	state ThreadState,
	now time.Time,
	turnID, userItemID, providerID, modelName, prompt string,
	settings model.TurnSettings,
	attachments []model.Attachment,
) Decision {
	turnIndex := state.CompletedTurns + 1
	if state.ActiveTurn != nil && state.ActiveTurn.Index >= turnIndex {
		turnIndex = state.ActiveTurn.Index + 1
	}
	turn := model.Turn{
		ID:        turnID,
		ThreadID:  state.Thread.ID,
		Index:     turnIndex,
		Status:    "running",
		StartedAt: now,
	}
	state.Thread.Status = model.ThreadRunning
	if providerID != "" {
		state.Thread.Provider = providerID
	}
	if modelName != "" {
		state.Thread.Model = modelName
	}
	state.Thread.Settings = settings
	state.Thread.UpdatedAt = now
	state.ActiveTurn = &turn
	state.WorkspaceBusyBy = state.Thread.ID

	events := []model.Event{
		{
			ThreadID: state.Thread.ID,
			TurnID:   turn.ID,
			Type:     model.EventThreadStatus,
			Time:     now,
			Data:     marshalRaw(model.ThreadStatusEventData{Status: model.ThreadRunning}),
		},
		{
			ThreadID: state.Thread.ID,
			TurnID:   turn.ID,
			Type:     model.EventTurnStarted,
			Time:     now,
			Data:     marshalRaw(turn),
		},
	}

	if userItemID != "" {
		item := model.Item{
			ID:      userItemID,
			TurnID:  turn.ID,
			Kind:    model.ItemUserMessage,
			Status:  model.ItemCompleted,
			Payload: marshalRaw(model.MessagePayload{Text: prompt, Attachments: attachments}),
		}
		events = append(events,
			model.Event{
				ThreadID: state.Thread.ID,
				TurnID:   turn.ID,
				ItemID:   item.ID,
				Type:     model.EventItemStarted,
				Time:     now,
				Data:     marshalRaw(item),
			},
			model.Event{
				ThreadID: state.Thread.ID,
				TurnID:   turn.ID,
				ItemID:   item.ID,
				Type:     model.EventItemCompleted,
				Time:     now,
				Data:     marshalRaw(item),
			},
		)
	}

	effects := []Effect{
		{
			Kind:     EffectCheckpoint,
			ThreadID: state.Thread.ID,
			TurnID:   turn.ID,
			Phase:    "before",
		},
		{
			Kind:     EffectRunTurn,
			ThreadID: state.Thread.ID,
			TurnID:   turn.ID,
			Provider: state.Thread.Provider,
			Model:    state.Thread.Model,
			Prompt:   prompt,
			Settings: settings,
		},
	}

	return Decision{Next: state, Events: events, Effects: effects}
}

func decideInterrupt(state ThreadState, cmd CmdInterrupt) Decision {
	now := normalizeTime(cmd.Now)
	if !IsActiveStatus(state.Thread.Status) {
		return Decision{Next: state, Err: ErrNotRunning}
	}
	turnID := ""
	if state.ActiveTurn != nil {
		turnID = state.ActiveTurn.ID
	}
	state.Thread.Status = model.ThreadStopped
	state.Thread.UpdatedAt = now
	state.PendingApprovals = 0
	return Decision{
		Next: state,
		Events: []model.Event{
			{
				ThreadID: state.Thread.ID,
				TurnID:   turnID,
				Type:     model.EventThreadStatus,
				Time:     now,
				Data:     marshalRaw(model.ThreadStatusEventData{Status: model.ThreadStopped}),
			},
		},
		Effects: []Effect{
			{
				Kind:     EffectCancelTurn,
				ThreadID: state.Thread.ID,
				TurnID:   turnID,
				Reason:   "interrupted",
			},
		},
	}
}

func decideApprovalRequested(state ThreadState, cmd CmdApprovalRequested) Decision {
	now := normalizeTime(cmd.Now)
	app := cmd.Approval
	if app.ThreadID == "" {
		app.ThreadID = state.Thread.ID
	}
	if app.Status == "" {
		app.Status = "pending"
	}
	if app.CreatedAt.IsZero() {
		app.CreatedAt = now
	}
	state.PendingApprovals++
	state.Thread.Status = model.ThreadWaitingApproval
	state.Thread.UpdatedAt = now
	return Decision{
		Next: state,
		Events: []model.Event{
			{
				ThreadID: state.Thread.ID,
				TurnID:   app.TurnID,
				ItemID:   app.ItemID,
				Type:     model.EventApprovalRequested,
				Time:     now,
				Data:     marshalRaw(app),
			},
			{
				ThreadID: state.Thread.ID,
				TurnID:   app.TurnID,
				Type:     model.EventThreadStatus,
				Time:     now,
				Data:     marshalRaw(model.ThreadStatusEventData{Status: model.ThreadWaitingApproval}),
			},
		},
		Effects: []Effect{
			{
				Kind:       EffectNotify,
				ThreadID:   state.Thread.ID,
				TurnID:     app.TurnID,
				NotifyKind: "approval",
			},
		},
	}
}

func decideApprovalResolved(state ThreadState, cmd CmdApprovalResolved) Decision {
	now := normalizeTime(cmd.Now)
	if state.PendingApprovals > 0 {
		state.PendingApprovals--
	}
	turnID := ""
	if state.ActiveTurn != nil {
		turnID = state.ActiveTurn.ID
	}
	events := []model.Event{
		{
			ThreadID: state.Thread.ID,
			TurnID:   turnID,
			Type:     model.EventApprovalResolved,
			Time:     now,
			Data: marshalRaw(model.Approval{
				ID:         cmd.ApprovalID,
				ThreadID:   state.Thread.ID,
				TurnID:     turnID,
				Status:     "resolved",
				Decision:   cmd.Decision,
				ResolvedAt: now,
			}),
		},
	}
	if state.PendingApprovals == 0 && state.Thread.Status == model.ThreadWaitingApproval {
		state.Thread.Status = model.ThreadRunning
		state.Thread.UpdatedAt = now
		events = append(events, model.Event{
			ThreadID: state.Thread.ID,
			TurnID:   turnID,
			Type:     model.EventThreadStatus,
			Time:     now,
			Data:     marshalRaw(model.ThreadStatusEventData{Status: model.ThreadRunning}),
		})
	}
	return Decision{Next: state, Events: events}
}

func decideUsageUpdated(state ThreadState, cmd CmdUsageUpdated) Decision {
	now := normalizeTime(cmd.Now)
	state.Thread.Usage = cmd.Usage
	state.Thread.UpdatedAt = now
	if state.ActiveTurn != nil {
		state.ActiveTurn.Usage = cmd.Usage
	}

	events := []model.Event{
		{
			ThreadID: state.Thread.ID,
			TurnID:   cmd.TurnID,
			Type:     model.EventUsageUpdated,
			Time:     now,
			Data:     marshalRaw(cmd.Usage),
		},
	}
	return Decision{Next: state, Events: events}
}

func decideTurnFinished(state ThreadState, cmd CmdTurnFinished) Decision {
	now := normalizeTime(cmd.Now)
	turnID := cmd.TurnID
	var turn model.Turn
	if state.ActiveTurn != nil {
		turn = *state.ActiveTurn
		if turnID == "" {
			turnID = turn.ID
		}
	} else {
		turn = model.Turn{ID: turnID, ThreadID: state.Thread.ID, Index: state.CompletedTurns + 1}
	}

	var events []model.Event
	var effects []Effect

	if cmd.Usage.InputTokens > 0 || cmd.Usage.OutputTokens > 0 || cmd.Usage.ContextTokens > 0 || cmd.Usage.CostKnown {
		state.Thread.Usage = cmd.Usage
		turn.Usage = cmd.Usage
	}

	alreadyPaused := state.Thread.Status == model.ThreadPaused
	turnStatus := "completed"
	threadStatus := model.ThreadCompleted

	var failureCode string
	if alreadyPaused {
		turnStatus = "paused"
		threadStatus = model.ThreadPaused
	} else if cmd.Canceled {
		turnStatus = "stopped"
		threadStatus = model.ThreadStopped
	} else if cmd.Err != nil {
		turnStatus = "failed"
		threadStatus = model.ThreadFailed
		cls := ClassifyError(cmd.Err, now)
		code := cmd.ErrCode
		if code == "" {
			code = cls.Code
		}
		failureCode = code
		resetAt := cmd.ResetAt
		if resetAt == "" {
			resetAt = cls.ResetAt
		}
		account := ""
		if code == "usage_limit" {
			account = cmd.Account
		}
		if cmd.ErrorItem != "" {
			errItem := model.Item{
				ID:     cmd.ErrorItem,
				TurnID: turnID,
				Kind:   model.ItemError,
				Status: model.ItemFailed,
				Payload: marshalRaw(model.ErrorPayload{
					Message:     cmd.Err.Error(),
					Code:        code,
					FailureKind: cls.FailureKind,
					Window:      cls.Window,
					Retryable:   cls.Retryable,
					ResetAt:     resetAt,
					Account:     account,
				}),
			}
			events = append(events,
				model.Event{
					ThreadID: state.Thread.ID,
					TurnID:   turnID,
					ItemID:   errItem.ID,
					Type:     model.EventItemStarted,
					Time:     now,
					Data:     marshalRaw(errItem),
				},
				model.Event{
					ThreadID: state.Thread.ID,
					TurnID:   turnID,
					ItemID:   errItem.ID,
					Type:     model.EventItemCompleted,
					Time:     now,
					Data:     marshalRaw(errItem),
				},
			)
		}
	}

	turn.Status = turnStatus
	turn.EndedAt = now
	state.CompletedTurns++
	state.ActiveTurn = nil
	state.PendingApprovals = 0
	state.Thread.Status = threadStatus
	state.Thread.UpdatedAt = now
	if state.WorkspaceBusyBy == state.Thread.ID {
		state.WorkspaceBusyBy = ""
	}

	events = append(events,
		model.Event{
			ThreadID: state.Thread.ID,
			TurnID:   turnID,
			Type:     model.EventTurnCompleted,
			Time:     now,
			Data:     marshalRaw(turn),
		},
		model.Event{
			ThreadID: state.Thread.ID,
			TurnID:   turnID,
			Type:     model.EventThreadStatus,
			Time:     now,
			Data:     marshalRaw(model.ThreadStatusEventData{Status: threadStatus}),
		},
	)

	effects = append(effects, Effect{
		Kind:     EffectCheckpoint,
		ThreadID: state.Thread.ID,
		TurnID:   turnID,
		Phase:    "after",
	})

	nextIdx := -1
	for i, q := range state.Queue {
		if q.State == "returned" {
			continue
		}
		if threadStatus == model.ThreadCompleted && !state.Thread.QueuePaused {
			nextIdx = i
			break
		}
		if (threadStatus == model.ThreadStopped || (threadStatus == model.ThreadFailed && failureCode != "usage_limit")) && q.FromOrchestration {
			nextIdx = i
			break
		}
	}

	if nextIdx >= 0 {
		nextMsg := state.Queue[nextIdx]
		remaining := make([]model.QueuedMessage, 0, len(state.Queue)-1)
		remaining = append(remaining, state.Queue[:nextIdx]...)
		remaining = append(remaining, state.Queue[nextIdx+1:]...)
		state.Queue = remaining
		events = append(events, model.Event{
			ThreadID: state.Thread.ID,
			Type:     model.EventQueueUpdated,
			Time:     now,
			Data:     marshalRaw(state.Queue),
		})
		effects = append(effects, Effect{
			Kind:     EffectStartQueued,
			ThreadID: state.Thread.ID,
			Queued:   &nextMsg,
		})
	} else {
		if len(state.Queue) > 0 {
			switch {
			case threadStatus == model.ThreadStopped:
				state.Thread.QueuePaused = true
				state.Thread.QueuePauseReason = "stopped"
			case threadStatus == model.ThreadFailed && failureCode == "usage_limit":
				state.Thread.QueuePaused = true
				state.Thread.QueuePauseReason = "usage_limit"
			case threadStatus == model.ThreadFailed:
				state.Thread.QueuePaused = true
				state.Thread.QueuePauseReason = "failed"
			}
		}
		effects = append(effects, Effect{
			Kind:       EffectNotify,
			ThreadID:   state.Thread.ID,
			TurnID:     turnID,
			NotifyKind: string(threadStatus),
		})
	}

	return Decision{Next: state, Events: events, Effects: effects}
}

func decideQueueRemove(state ThreadState, cmd CmdQueueRemove) Decision {
	now := normalizeTime(cmd.Now)
	idx := -1
	for i, m := range state.Queue {
		if m.ID == cmd.QueueID {
			idx = i
			break
		}
	}
	if idx < 0 {
		return Decision{Next: state, Err: ErrQueueNotFound}
	}
	nextQueue := make([]model.QueuedMessage, 0, len(state.Queue)-1)
	nextQueue = append(nextQueue, state.Queue[:idx]...)
	nextQueue = append(nextQueue, state.Queue[idx+1:]...)
	state.Queue = nextQueue
	return Decision{
		Next: state,
		Events: []model.Event{
			{
				ThreadID: state.Thread.ID,
				Type:     model.EventQueueUpdated,
				Time:     now,
				Data:     marshalRaw(state.Queue),
			},
		},
	}
}

func decideRecover(state ThreadState, cmd CmdRecover) Decision {
	now := normalizeTime(cmd.Now)
	if !IsActiveStatus(state.Thread.Status) {
		return Decision{Next: state}
	}
	turnID := ""
	if state.ActiveTurn != nil {
		turnID = state.ActiveTurn.ID
		state.ActiveTurn.Status = "stopped"
		state.ActiveTurn.EndedAt = now
		state.ActiveTurn = nil
	}
	state.Thread.Status = model.ThreadStopped
	state.Thread.UpdatedAt = now
	state.PendingApprovals = 0
	if state.WorkspaceBusyBy == state.Thread.ID {
		state.WorkspaceBusyBy = ""
	}
	return Decision{
		Next: state,
		Events: []model.Event{
			{
				ThreadID: state.Thread.ID,
				TurnID:   turnID,
				Type:     model.EventThreadStatus,
				Time:     now,
				Data:     marshalRaw(model.ThreadStatusEventData{Status: model.ThreadStopped}),
			},
		},
	}
}
