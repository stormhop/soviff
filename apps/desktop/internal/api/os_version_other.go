//go:build !darwin && !windows

package api

func osVersion() string { return "" }
