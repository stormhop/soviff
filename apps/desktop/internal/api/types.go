package api

import "github.com/stormhop/hunklo/internal/model"

type (
	Query        = model.Query
	Commit       = model.Commit
	File         = model.File
	Snapshot     = model.Snapshot
	History      = model.History
	Line         = model.Line
	Diff         = model.Diff
	GitAction    = model.GitAction
	LineEdit     = model.LineEdit
	Comment      = model.Comment
	Notes        = model.Notes
	Preferences  = model.Preferences
	Provider     = model.Provider
	AgentEvent   = model.AgentEvent
	AgentSession = model.AgentSession
	AgentRequest = model.AgentRequest
)
