package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/api"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	dbstore "github.com/stormhop/soviff/apps/desktop/internal/store"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	if len(os.Args) == 3 && os.Args[1] == "--ptyd" {
		if err := pty.Serve(os.Args[2]); err != nil {
			log.Fatal(err)
		}
		return
	}
	if len(os.Args) == 4 && os.Args[1] == "permission-mcp" {
		if err := provider.RunPermissionMCP(os.Args[2], os.Args[3]); err != nil {
			log.Print(err)
			os.Exit(1)
		}
		return
	}
	addr := flag.String("listen", "127.0.0.1:7421", "Listen address")
	dir := flag.String("state", "", "State directory")
	fixture := flag.String("fixture", "", "Preview fixture")
	assets := flag.String("assets", "", "Frontend build directory")
	flag.Parse()
	if *fixture != "" {
		if *fixture != "orca-parity" && *fixture != "agent-cycle" {
			log.Fatalf("Unknown fixture %q", *fixture)
		}
		state, err := prepareParity(*dir)
		if err != nil {
			log.Fatal(err)
		}
		if *dir == "" {
			defer os.RemoveAll(state)
		}
		*dir = state
	}
	var e error
	store := &api.Store{Dir: *dir}
	if *dir == "" {
		store, e = api.NewStore()
	}
	if e != nil {
		log.Fatal(e)
	}

	mux := http.NewServeMux()
	harness := api.NewHarness(store)
	defer harness.Close()
	if e = harness.StartRuntime(); e != nil {
		log.Fatal(e)
	}
	srv := &api.API{Store: store, Harness: harness}
	defer srv.Close()
	if *fixture != "" {
		if err := seedParity(store.Dir, *fixture == "agent-cycle"); err != nil {
			log.Fatal(err)
		}
		registerParity(mux)
		defer srv.QuitTerminals(context.Background())
	}
	mux.Handle("/api/", srv)
	dist := "frontend/dist"
	if _, err := os.Stat(dist); err != nil {
		dist = "apps/desktop/frontend/dist"
	}
	if *assets != "" {
		dist = *assets
	}
	if *fixture != "" {
		registerParityIndex(mux, dist)
	}
	mux.Handle("/", http.FileServer(http.Dir(dist)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv.NotifyAuthorization = func() (bool, error) { return true, nil }
	srv.NotificationPermission = func(context.Context) (string, error) { return "enabled", nil }
	srv.DeliverActivity = func(row dbstore.Activity, _ api.AppSettings) error {
		log.Printf("desktop notification %s %s", row.Kind, row.ID)
		return nil
	}
	srv.WatchActivity(ctx, func() bool { return true })
	server := &http.Server{Addr: *addr, Handler: api.LoopbackOnly(mux), ReadHeaderTimeout: 5 * time.Second}
	go func() { <-ctx.Done(); server.Close() }()
	listener, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("Preview listening at http://%s\n", listener.Addr())
	if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Print(err)
	}
}
