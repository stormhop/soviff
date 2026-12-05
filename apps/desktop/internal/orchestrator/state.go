package orchestrator

import (
	"errors"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

var (
	ErrGitWriteInProgress = errors.New("A Git operation is in progress in this workspace")
	ErrWorkspaceBusy      = errors.New("An agent is already running in this workspace")
	ErrNotRunning         = errors.New("Thread is not running")
	ErrNotPaused          = errors.New("Thread is not paused")
	ErrQueueNotFound      = errors.New("Queued message not found")
	ErrEmptyPrompt        = errors.New("Enter a task of at most 64 KB")
)

type ThreadState struct {
	Thread           model.Thread
	ActiveTurn       *model.Turn
	CompletedTurns   int
	PendingApprovals int
	Queue            []model.QueuedMessage
	WorkspaceBusyBy  string
	GitWriteLocked   bool
}

type Command interface {
	commandMarker()
}

type CmdSend struct {
	Now         time.Time
	TurnID      string
	UserItemID  string
	QueueID     string
	Provider    string
	Model       string
	ModelPtr    *string
	Prompt      string
	Attachments []model.Attachment
	Settings    model.TurnSettings
}

func (CmdSend) commandMarker() {}

type CmdContinue struct {
	Now        time.Time
	TurnID     string
	UserItemID string
	Prompt     string
	Settings   model.TurnSettings
}

func (CmdContinue) commandMarker() {}

type CmdInterrupt struct {
	Now time.Time
}

func (CmdInterrupt) commandMarker() {}

type CmdApprovalRequested struct {
	Now      time.Time
	Approval model.Approval
}

func (CmdApprovalRequested) commandMarker() {}

type CmdApprovalResolved struct {
	Now        time.Time
	ApprovalID string
	Decision   string
}

func (CmdApprovalResolved) commandMarker() {}

type CmdUsageUpdated struct {
	Now    time.Time
	TurnID string
	Usage  model.Usage
}

func (CmdUsageUpdated) commandMarker() {}

type CmdTurnFinished struct {
	Now       time.Time
	TurnID    string
	Err       error
	ErrCode   string
	ResetAt   string
	Account   string
	Canceled  bool
	Usage     model.Usage
	ErrorItem string
}

func (CmdTurnFinished) commandMarker() {}

type CmdQueueRemove struct {
	Now     time.Time
	QueueID string
}

func (CmdQueueRemove) commandMarker() {}

type CmdRecover struct {
	Now time.Time
}

func (CmdRecover) commandMarker() {}

type EffectKind string

const (
	EffectRunTurn     EffectKind = "run_turn"
	EffectCancelTurn  EffectKind = "cancel_turn"
	EffectStartQueued EffectKind = "start_queued"
	EffectCheckpoint  EffectKind = "checkpoint"
	EffectNotify      EffectKind = "notify"
)

type Effect struct {
	Kind       EffectKind
	ThreadID   string
	TurnID     string
	Phase      string
	Reason     string
	Provider   string
	Model      string
	Prompt     string
	Settings   model.TurnSettings
	Queued     *model.QueuedMessage
	NotifyKind string
}

type Decision struct {
	Next    ThreadState
	Events  []model.Event
	Effects []Effect
	Queued  *model.QueuedMessage
	Err     error
}

func IsActiveStatus(status model.ThreadStatus) bool {
	return status == model.ThreadStarting ||
		status == model.ThreadRunning ||
		status == model.ThreadWaitingApproval
}

func StateFromSnapshot(snap model.ThreadSnapshot, workspaceBusyBy string, gitWriteLocked bool) ThreadState {
	var activeTurn *model.Turn
	completed := 0
	for i := range snap.Turns {
		if snap.Turns[i].Status == "running" {
			t := snap.Turns[i]
			activeTurn = &t
		} else if snap.Turns[i].Status != "reverted" {
			completed++
		}
	}
	pending := 0
	for _, a := range snap.Approvals {
		if a.Status == "pending" {
			pending++
		}
	}
	queue := append([]model.QueuedMessage(nil), snap.Queue...)
	return ThreadState{
		Thread:           snap.Thread,
		ActiveTurn:       activeTurn,
		CompletedTurns:   completed,
		PendingApprovals: pending,
		Queue:            queue,
		WorkspaceBusyBy:  workspaceBusyBy,
		GitWriteLocked:   gitWriteLocked,
	}
}
