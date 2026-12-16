//go:build !windows && (!darwin || !cgo)

package power

import "errors"

type Native struct{}

func (Native) Acquire() (uint32, error) { return 0, errors.New("Keep awake requires macOS") }
func (Native) Release(uint32) error     { return nil }
