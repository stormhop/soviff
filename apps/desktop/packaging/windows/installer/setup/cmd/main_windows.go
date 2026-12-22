package main

import (
	"os"
	"strconv"

	"github.com/stormhop/soviff/apps/desktop/packaging/windows/installer/setup"
)

var payloadSize string

func main() {
	size, err := strconv.ParseInt(payloadSize, 10, 64)
	if err != nil || size <= 0 || len(os.Args) != 5 {
		os.Exit(2)
	}
	switch os.Args[4] {
	case "install", "uninstall":
		os.Exit(setup.Run(os.Args[1], os.Args[2], os.Args[3], os.Args[4] == "uninstall", size))
	default:
		os.Exit(2)
	}
}
