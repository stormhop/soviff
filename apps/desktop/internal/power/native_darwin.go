package power

// #cgo LDFLAGS: -framework IOKit -framework CoreFoundation
// #include "assertion.h"
import "C"
import "fmt"

type Native struct{}

func (Native) Acquire() (uint32, error) {
	var id C.uint32_t
	if result := C.acquireIdleAssertion(&id); result != 0 {
		return 0, fmt.Errorf("IOPMAssertionCreate: %d", result)
	}
	return uint32(id), nil
}
func (Native) Release(id uint32) error {
	if result := C.releaseIdleAssertion(C.uint32_t(id)); result != 0 {
		return fmt.Errorf("IOPMAssertionRelease: %d", result)
	}
	return nil
}
