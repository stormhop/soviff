//go:build darwin && cgo

package main

/*
#cgo CFLAGS: -fobjc-arc
#cgo LDFLAGS: -framework AppKit -framework WebKit
void soviff_wake_web_memory(void *handle);
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

func wakeWebMemory(window *application.WebviewWindow) {
	application.InvokeAsync(func() {
		if handle := window.NativeWindow(); handle != nil {
			C.soviff_wake_web_memory(handle)
		}
	})
}
