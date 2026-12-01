package main

import (
	"context"
	"errors"
	"flag"
	"github.com/stormhop/hunklo/internal/api"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
)

func main() {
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
	mux.Handle("/api/", &api.API{Store: store, Harness: harness})
	mux.Handle("/", http.FileServer(http.Dir("frontend/dist")))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	server := &http.Server{Addr: *addr, Handler: mux}
	go func() { <-ctx.Done(); server.Close() }()
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Print(err)
	}
}
