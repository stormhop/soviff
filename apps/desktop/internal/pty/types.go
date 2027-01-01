package pty

import (
	"errors"
	"time"
)

const Version = "6"

const (
	AckStallTimeout        = 3 * time.Second
	MaxWritePending        = 2 << 20
	HiddenDeltaLimit int64 = 128 << 10
	MaxSnapshotBytes       = 2 << 20
)

var ErrWriteBufferFull = errors.New("PTY write buffer full")

type AccountSwitch struct {
	Provider   string `json:"provider"`
	From       string `json:"from"`
	To         string `json:"to"`
	Policy     string `json:"policy"`
	Binary     string `json:"binary"`
	HomeKey    string `json:"homeKey"`
	SystemHome string `json:"systemHome"`
	OldHome    string `json:"oldHome"`
	NewHome    string `json:"newHome"`
}

type PendingAccountSwitch struct {
	PID       int    `json:"pid"`
	Provider  string `json:"provider"`
	Account   string `json:"account"`
	Resumable bool   `json:"resumable"`
}

type Request struct {
	ExpectedCreated int64          `json:"expectedCreated,omitempty"`
	AccountChange   *AccountSwitch `json:"accountChange,omitempty"`
	AccountID       string         `json:"accountId,omitempty"`
	ObservedOffset  *int64         `json:"observedOffset,omitempty"`
	ForkChatID      string         `json:"forkChatId,omitempty"`
	ExpectedPID     int            `json:"expectedPid,omitempty"`
	Spec
	Data string `json:"data"`
	Cols uint16 `json:"cols"`
	Rows uint16 `json:"rows"`
}

type Event struct {
	WorkspaceID string `json:"workspaceId,omitempty"`
	Seq         int64  `json:"seq"`
	ID          string `json:"id"`
	Kind        string `json:"kind"`
	Title       string `json:"title,omitempty"`
	Code        int    `json:"code"`
}

type Spec struct {
	Args        []string `json:"args,omitzero"`
	Script      string   `json:"script,omitempty"`
	Env         []string `json:"env,omitempty"`
	Log         string   `json:"log,omitempty"`
	ID          string   `json:"id"`
	WorkspaceID string   `json:"workspaceId"`
	Cwd         string   `json:"cwd"`
	Shell       string   `json:"shell,omitempty"`
	Command     string   `json:"command,omitempty"`
	Title       string   `json:"title,omitempty"`
	Color       string   `json:"color,omitempty"`
	Limit       int      `json:"limit,omitempty"`
	Scrollback  int      `json:"scrollback,omitempty"`
}

type Info struct {
	AccountSwitch      *PendingAccountSwitch `json:"accountSwitch,omitempty"`
	PID                int                   `json:"pid,omitempty"`
	ProcessTitle       string                `json:"processTitle,omitempty"`
	ForegroundProcess  string                `json:"foregroundProcess,omitempty"`
	HasForegroundChild bool                  `json:"hasForegroundChild,omitempty"`
	Created            int64                 `json:"created"`
	Spec
	Exited bool  `json:"exited"`
	Code   int   `json:"code"`
	Offset int64 `json:"offset"`
}
