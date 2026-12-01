package main

import (
	"context"
	"errors"
	"flag"
	"github.com/stormhop/hunklo/apps/desktop/internal/api"
	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	if len(os.Args) == 4 && os.Args[1] == "permission-mcp" {
		if err := provider.RunPermissionMCP(os.Args[2], os.Args[3]); err != nil {
			log.Print(err)
			os.Exit(1)
		}
		return
	}
	addr := flag.String("listen", "127.0.0.1:7421", "Listen address")
	dir := flag.String("state", "", "State directory")
	flag.Parse()
	store, e := api.NewStore()
	if e != nil {
		log.Fatal(e)
	}
	if *dir != "" {
		store.Dir = *dir
	}
	mux := http.NewServeMux()
	harness := api.NewHarness(store)
	defer harness.Close()
	srv := &api.API{Store: store, Harness: harness}
	defer srv.Close()
	mux.Handle("/api/", srv)
	dist := "frontend/dist"
	if _, err := os.Stat(dist); err != nil {
		dist = "apps/desktop/frontend/dist"
	}
	mux.Handle("/", http.FileServer(http.Dir(dist)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	server := &http.Server{Addr: *addr, Handler: mux}
	go func() { <-ctx.Done(); server.Close() }()
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Print(err)
	}
}
