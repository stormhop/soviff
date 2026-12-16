//go:build !windows && (!darwin || !cgo)

package main

import "errors"

func startSystemDictation() (bool, error) {
	return false, errors.New("System dictation is unavailable on this platform")
}
