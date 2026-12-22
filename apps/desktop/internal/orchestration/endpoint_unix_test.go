//go:build !windows

package orchestration

import (
	"errors"
	"testing"
	"time"
)

func TestSecondInstanceReportsRunningCopy(t *testing.T) {
	previous := lockWait
	lockWait = 200 * time.Millisecond
	defer func() { lockWait = previous }()
	state := t.TempDir()
	first, err := Listen(state, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = Listen(state, nil); !errors.Is(err, ErrRunning) {
		t.Fatalf("second instance: %v", err)
	}
	lockWait = 5 * time.Second
	timer := time.AfterFunc(150*time.Millisecond, first.Close)
	defer timer.Stop()
	next, err := Listen(state, nil)
	if err != nil {
		t.Fatalf("reopening while the previous copy quits: %v", err)
	}
	next.Close()
}
