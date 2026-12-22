package main

import (
	"log"
	"net"
	"os"
	"os/exec"
)

const startupErrorScript = `on run argv
	activate
	display alert "Soviff could not start" message (item 1 of argv) as critical buttons {"OK"} default button "OK"
end run`

func startupError(err error) {
	log.Print(err)
	exec.Command("/usr/bin/osascript", "-e", startupErrorScript, "--", err.Error()).Run()
	os.Exit(1)
}

func desktopInstance(string) (net.Listener, bool, error) { return nil, false, nil }
func receiveLaunches(net.Listener, func(string))         {}

func systemDark() bool {
	out, err := exec.Command("/usr/bin/defaults", "read", "-g", "AppleInterfaceStyle").Output()
	return err == nil && len(out) > 0
}
