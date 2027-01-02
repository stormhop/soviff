//go:build darwin && cgo

package main

/*
#cgo CFLAGS: -fobjc-arc
#cgo LDFLAGS: -framework AppKit
void tovvu_place_traffic_lights(void *handle);
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

func placeTrafficLights(window *application.WebviewWindow) {
	application.InvokeSync(func() {
		if handle := window.NativeWindow(); handle != nil {
			C.tovvu_place_traffic_lights(handle)
		}
	})
}
