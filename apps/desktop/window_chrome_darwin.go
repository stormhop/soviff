//go:build darwin && cgo

package main

/*
#cgo CFLAGS: -fobjc-arc
#cgo LDFLAGS: -framework AppKit
void soviff_place_traffic_lights(void *handle);
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

func placeTrafficLights(window *application.WebviewWindow) {
	application.InvokeSync(func() {
		if handle := window.NativeWindow(); handle != nil {
			C.soviff_place_traffic_lights(handle)
		}
	})
}
