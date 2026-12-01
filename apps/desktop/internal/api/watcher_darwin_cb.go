//go:build darwin && cgo

package api

/*
#include <stdint.h>
*/
import "C"

import (
	"runtime/cgo"
	"unsafe"
)

//export hunkloFSEventsGoCallback
func hunkloFSEventsGoCallback(handle C.uintptr_t, count C.int, paths **C.char) {
	if handle == 0 || count <= 0 || paths == nil {
		return
	}
	cb, ok := cgo.Handle(handle).Value().(func([]string))
	if !ok || cb == nil {
		return
	}
	raw := unsafe.Slice(paths, int(count))
	list := make([]string, 0, len(raw))
	for _, p := range raw {
		if p != nil {
			list = append(list, C.GoString(p))
		}
	}
	cb(list)
}
