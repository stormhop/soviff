package power

import (
	"errors"
	"runtime"
	"sync"

	"golang.org/x/sys/windows"
)

type Native struct{}

var assertions struct {
	sync.Mutex
	next uint32
	stop map[uint32]chan struct{}
}

var setThreadExecutionState = windows.NewLazySystemDLL("kernel32.dll").NewProc("SetThreadExecutionState")

func (Native) Acquire() (uint32, error) {
	const continuous = 0x80000000
	const systemRequired = 1
	started := make(chan bool)
	stop := make(chan struct{})
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		result, _, _ := setThreadExecutionState.Call(continuous | systemRequired)
		started <- result != 0
		if result == 0 {
			return
		}
		<-stop
		setThreadExecutionState.Call(continuous)
	}()
	if !<-started {
		return 0, errors.New("Could not prevent Windows from sleeping")
	}
	assertions.Lock()
	defer assertions.Unlock()
	if assertions.stop == nil {
		assertions.stop = map[uint32]chan struct{}{}
	}
	assertions.next++
	assertions.stop[assertions.next] = stop
	return assertions.next, nil
}
func (Native) Release(id uint32) error {
	assertions.Lock()
	defer assertions.Unlock()
	if stop := assertions.stop[id]; stop != nil {
		close(stop)
		delete(assertions.stop, id)
	}
	return nil
}
