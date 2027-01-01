package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/api"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"github.com/stormhop/soviff/apps/desktop/internal/remote"
	dbstore "github.com/stormhop/soviff/apps/desktop/internal/store"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"
)

func main() {
	if remote.Connector(os.Args[1:]) {
		return
	}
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
	assets := flag.String("assets", os.Getenv("SOVIFF_SMOKE_ASSETS"), "Frontend build directory")
	isolatedAccounts := flag.Bool("isolated-accounts", false, "Keep test accounts in memory")
	metrics := flag.Bool("metrics", false, "Expose Go runtime metrics for performance tests")
	flag.Parse()
	if *fixture != "" {
		if *fixture != "demo" && *fixture != "agent-cycle" && *fixture != "jira" {
			log.Fatalf("Unknown fixture %q", *fixture)
		}
		state, err := prepareDemo(*dir)
		if err != nil {
			log.Fatal(err)
		}
		if *dir == "" {
			defer os.RemoveAll(state)
		}
		*dir = state
	}
	if *isolatedAccounts || *fixture != "" {
		tracker.DefaultSecretStore = &previewSecrets{values: loadPreviewSecrets()}
	}
	if *fixture == "jira" {
		if err := startFakeJira(); err != nil {
			log.Fatal(err)
		}
	}
	var e error
	store := &api.Store{Dir: *dir}
	if *dir == "" {
		store, e = api.NewStore()
	}
	if e != nil {
		log.Fatal(e)
	}

	if logFile, err := api.StartLog(store.Dir); err != nil {
		log.Print(err)
	} else {
		defer logFile.Close()
	}
	mux := http.NewServeMux()
	harness := api.NewHarness(store)
	defer harness.Close()
	if e = harness.StartRuntime(); e != nil {
		log.Fatal(e)
	}
	srv := &api.API{Store: store, Harness: harness}
	if *isolatedAccounts && *dir != "" {
		reader := os.DirFS(filepath.Join(*assets, "remote"))
		switch os.Getenv("SOVIFF_SMOKE_PAIRING") {
		case "1":
			defer srv.QuitTerminals(context.Background())
			defer startPairingFixture(srv, reader, os.DirFS(filepath.Join(*assets, "speech")))()
		case "live":
			manager := remote.NewManager(harness.DB(), nil, nil, reader, srv, remote.Source{State: filepath.Join(store.Dir, "remote.json")})
			defer manager.Close()
			srv.RemotePanel = manager.Desktop
		}
	}
	defer srv.Close()
	if *fixture != "" {
		if err := seedDemo(store.Dir, *fixture == "agent-cycle"); err != nil {
			log.Fatal(err)
		}
		registerDemo(mux)
		defer srv.QuitTerminals(context.Background())
	}
	if err := srv.MigrateSpaces(context.Background()); err != nil {
		log.Fatal(err)
	}
	if *metrics {
		mux.HandleFunc("GET /debug/runtime", func(w http.ResponseWriter, r *http.Request) {
			var m runtime.MemStats
			runtime.ReadMemStats(&m)
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"goroutines": runtime.NumGoroutine(), "goHeap": m.HeapAlloc, "gc": m.NumGC})
		})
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
		registerDemoIndex(mux, dist)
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
