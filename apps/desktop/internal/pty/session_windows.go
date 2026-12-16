//go:build windows

package pty

import (
	"os"
	"sync"

	"golang.org/x/sys/windows"
)

type session struct {
	move *AccountSwitch
	sync.Mutex
	reader          sync.Mutex
	inputGeneration uint64
	info            Info
	history         []byte
	start           int
	used            int
	file            *os.File
	output          *os.File
	logFile         *os.File
	outputDone      chan struct{}
	process         windows.Handle
	job             windows.Handle
	pseudo          windows.Handle
	pid             int
	foregroundPID   int
	change          chan struct{}
	done            chan struct{}
	consumers       map[*flowConsumer]struct{}
	paused          bool
	stopping        bool
	flowCh          chan struct{}
	snap            *screenSnapshot
	writeMu         sync.Mutex
	writeCond       *sync.Cond
	writeBuf        []byte
	writeClosed     bool
	writeDone       chan struct{}
	saved           bool
	savedOffset     int64
	savedTitle      string
	savedExit       bool
}
