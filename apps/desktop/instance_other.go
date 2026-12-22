//go:build !windows && !darwin

package main

import (
	"log"
	"net"
)

func startupError(err error)                             { log.Fatal(err) }
func desktopInstance(string) (net.Listener, bool, error) { return nil, false, nil }
func receiveLaunches(net.Listener, func(string))         {}
func systemDark() bool                                   { return true }
