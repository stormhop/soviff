//go:build darwin && cgo

package main

/*
#cgo LDFLAGS: -framework AppKit
int hunklo_start_system_dictation(void);
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

func startSystemDictation() (bool, error) {
	return application.InvokeSyncWithResult(func() bool {
		return C.hunklo_start_system_dictation() != 0
	}), nil
}
