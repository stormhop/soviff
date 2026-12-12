//go:build darwin && cgo

package main

/*
#cgo LDFLAGS: -framework AppKit
int soviff_start_system_dictation(void);
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

func startSystemDictation() (bool, error) {
	return application.InvokeSyncWithResult(func() bool {
		return C.soviff_start_system_dictation() != 0
	}), nil
}
