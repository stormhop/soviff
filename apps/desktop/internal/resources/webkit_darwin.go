package resources

// #cgo LDFLAGS: -framework AppKit -framework WebKit
// #include "webkit.h"
import "C"

func webProcesses() []int {
	var pids [64]C.int
	n := int(C.hunkloWebProcesses(&pids[0], C.int(len(pids))))
	result := make([]int, 0, n)
	for _, pid := range pids[:n] {
		result = append(result, int(pid))
	}
	return result
}
