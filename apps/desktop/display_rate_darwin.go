//go:build darwin && cgo

package main

/*
#cgo CFLAGS: -fobjc-arc
#cgo LDFLAGS: -framework AppKit -framework WebKit
void soviff_use_display_refresh_rate(void *handle);
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

func useDisplayRefreshRate(window *application.WebviewWindow) {
	application.InvokeSync(func() {
		if handle := window.NativeWindow(); handle != nil {
			C.soviff_use_display_refresh_rate(handle)
		}
	})
}
