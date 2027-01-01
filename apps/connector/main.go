package main

import (
	"fmt"
	"net"
	"os"

	"github.com/cloudflare/cloudflared/cmd/cloudflared/cliutil"
	"github.com/cloudflare/cloudflared/cmd/cloudflared/tunnel"
	"github.com/cloudflare/cloudflared/cmd/cloudflared/updater"
	"github.com/cloudflare/cloudflared/metrics"
	"github.com/cloudflare/cloudflared/tracing"
	"github.com/urfave/cli/v2"
)

var version = "dev"

func main() {
	net.DefaultResolver.Dial = dialDNS
	os.Setenv("QUIC_GO_DISABLE_ECN", "1")
	metrics.RegisterBuildInfo("", "", version)
	info := cliutil.GetBuildInfo("", version)
	shutdown := make(chan struct{})
	tunnel.Init(info, shutdown)
	updater.Init(info)
	tracing.Init(version)
	app := &cli.App{
		Name:     "soviff-connector",
		Usage:    "Quick Tunnel connector for Soviff Remote, based on cloudflared",
		Version:  version,
		Commands: tunnel.Commands(),
	}
	if err := app.Run(os.Args); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
