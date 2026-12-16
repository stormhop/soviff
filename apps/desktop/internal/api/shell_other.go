//go:build !windows

package api

import "errors"

func windowsApp(string) string                       { return "" }
func windowsOpen(string, string, string, bool) error { return errors.New("Windows shell unavailable") }
