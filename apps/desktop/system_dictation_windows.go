package main

import (
	"errors"
	"github.com/wailsapp/wails/v3/pkg/w32"
	"golang.org/x/sys/windows"
	"os"
)

func startSystemDictation() (bool, error) {
	var pid uint32
	if _, err := windows.GetWindowThreadProcessId(windows.GetForegroundWindow(), &pid); err != nil || pid != uint32(os.Getpid()) {
		return false, errors.New("Focus the Soviff window to use voice typing")
	}
	w32.KeybdEvent(byte(w32.VK_LWIN), 0, 0, 0)
	w32.KeybdEvent('H', 0, 0, 0)
	w32.KeybdEvent('H', 0, w32.KEYEVENTF_KEYUP, 0)
	w32.KeybdEvent(byte(w32.VK_LWIN), 0, w32.KEYEVENTF_KEYUP, 0)
	return true, nil
}
