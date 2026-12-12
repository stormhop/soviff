package api

import "github.com/stormhop/soviff/apps/desktop/internal/model"

type (
	Query                   = model.Query
	Commit                  = model.Commit
	File                    = model.File
	Snapshot                = model.Snapshot
	History                 = model.History
	Line                    = model.Line
	Diff                    = model.Diff
	GitAction               = model.GitAction
	LineEdit                = model.LineEdit
	Comment                 = model.Comment
	Notes                   = model.Notes
	Preferences             = model.Preferences
	AppSettings             = model.AppSettings
	MenuCommand             = model.MenuCommand
	Provider                = model.Provider
	ProviderCapabilities    = model.ProviderCapabilities
	Attachment              = model.Attachment
	AgentRequest            = model.AgentRequest
	Thread                  = model.Thread
	ThreadStatus            = model.ThreadStatus
	TurnSettings            = model.TurnSettings
	Usage                   = model.Usage
	Turn                    = model.Turn
	Item                    = model.Item
	ItemKind                = model.ItemKind
	ItemStatus              = model.ItemStatus
	Event                   = model.Event
	EventType               = model.EventType
	Approval                = model.Approval
	QueuedMessage           = model.QueuedMessage
	Checkpoint              = model.Checkpoint
	ThreadSnapshot          = model.ThreadSnapshot
	ThreadListResponse      = model.ThreadListResponse
	ThreadCreateRequest     = model.ThreadCreateRequest
	ThreadSendRequest       = model.ThreadSendRequest
	ThreadIDRequest         = model.ThreadIDRequest
	ThreadRenameRequest     = model.ThreadRenameRequest
	ThreadsListRequest      = model.ThreadsListRequest
	ApprovalRespondRequest  = model.ApprovalRespondRequest
	QueueRemoveRequest      = model.QueueRemoveRequest
	CheckpointRevertRequest = model.CheckpointRevertRequest
)
