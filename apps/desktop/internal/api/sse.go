package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type eventSubscription struct {
	updates chan []string
	done    <-chan struct{}
}

var ssePingInterval = 15 * time.Second

func writeSSEEvent(w http.ResponseWriter, flusher http.Flusher, id uint64, eventType string, payload any) error {
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	if id > 0 {
		if _, err := fmt.Fprintf(w, "id: %d\n", id); err != nil {
			return err
		}
	}
	if eventType != "" {
		if _, err := fmt.Fprintf(w, "event: %s\n", eventType); err != nil {
			return err
		}
	}
	if _, err := fmt.Fprintf(w, "data: %s\n\n", data); err != nil {
		return err
	}
	flusher.Flush()
	return nil
}

func (a *API) handleEventsSSE(w http.ResponseWriter, r *http.Request) {
	if origin := r.Header.Get("Origin"); origin != "" {
		u, e := url.Parse(origin)
		if e != nil || u.Host != r.Host {
			http.Error(w, "Origin rejected", http.StatusForbidden)
			return
		}
	}
	a.streamEvents(w, r)
}

func (a *API) streamEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "Streaming unsupported", http.StatusInternalServerError)
		return
	}

	var since uint64
	hasSince := false
	if raw := strings.TrimSpace(r.URL.Query().Get("since")); raw != "" {
		if parsed, err := strconv.ParseUint(raw, 10, 64); err == nil {
			since = parsed
			hasSince = true
		}
	}
	if lastID := strings.TrimSpace(r.Header.Get("Last-Event-ID")); lastID != "" {
		if parsed, err := strconv.ParseUint(lastID, 10, 64); err == nil {
			if !hasSince || parsed > since {
				since = parsed
			}
			hasSince = true
		}
	}
	threadFilter := strings.TrimSpace(r.URL.Query().Get("thread"))
	repos := r.URL.Query()["repo"]

	client := r.URL.Query().Get("client")
	var updates chan []string
	if client != "" {
		if len(client) > 100 {
			http.Error(w, "Invalid client", 400)
			return
		}
		updates = make(chan []string, 1)
		subscription := &eventSubscription{updates, r.Context().Done()}
		a.eventClients.Store(client, subscription)
		defer a.eventClients.CompareAndDelete(client, subscription)
	}
	var sub <-chan model.Event
	unsub := func() {}
	var lastSeq uint64 = since
	if a.Harness != nil && a.Harness.DB() != nil {
		db := a.Harness.DB()
		sub, unsub = db.Hub().Subscribe(128)
		defer func() { unsub() }()
		if !hasSince {
			latest, err := db.LatestSeq()
			if err != nil {
				http.Error(w, "Event store unavailable", http.StatusServiceUnavailable)
				return
			}
			lastSeq = latest
		}
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	_, _ = fmt.Fprint(w, ": connected\n\n")
	flusher.Flush()

	replay := func() bool {
		const batch = 2000
		db := a.Harness.DB()
		high, err := db.LatestSeq()
		if err != nil {
			return false
		}
		for lastSeq < high && r.Context().Err() == nil {
			rows, err := db.Replay(lastSeq, threadFilter, batch)
			if err != nil {
				return false
			}
			for _, ev := range rows {
				if ev.Seq <= lastSeq {
					continue
				}
				if err := writeSSEEvent(w, flusher, ev.Seq, string(ev.Type), ev); err != nil {
					return false
				}
				lastSeq = ev.Seq
			}
			if len(rows) < batch {
				break
			}
		}
		return r.Context().Err() == nil
	}
	if hasSince && a.Harness != nil && a.Harness.DB() != nil && !replay() {
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	repoCh := make(chan model.Event, 32)
	watched := map[string]context.CancelFunc{}
	setRepos := func(repos []string) {
		wanted := map[string]bool{}
		for _, path := range repos {
			if path == "" {
				continue
			}
			var workspace model.Workspace
			if a.Harness != nil && a.Harness.DB() != nil {
				workspace, _ = a.Harness.DB().WorkspaceAtPath(path)
			}
			repo := path
			if workspace.Kind != "folder" {
				var e error
				repo, e = Root(path)
				if e != nil {
					continue
				}
			}
			wanted[repo] = true
			if _, exists := watched[repo]; exists {
				continue
			}
			child, stop := context.WithCancel(ctx)
			watched[repo] = stop
			if workspace.Kind == "folder" {
				go watchFolderEvents(child, workspace, repoCh)
			} else {
				go a.watchEventsRepo(child, repo, repoCh)
			}
		}
		for repo, stop := range watched {
			if !wanted[repo] {
				stop()
				delete(watched, repo)
			}
		}
	}
	setRepos(repos)

	ping := time.NewTicker(ssePingInterval)
	defer ping.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case ev, ok := <-sub:
			if !ok {
				hub := a.Harness.DB().Hub()
				if hub.Closed() {
					return
				}
				unsub()
				sub, unsub = hub.Subscribe(128)
				if !replay() {
					return
				}
				continue
			}
			if ev.Seq > 0 && ev.Seq <= lastSeq {
				continue
			}
			if threadFilter != "" && ev.ThreadID != threadFilter {
				continue
			}
			if err := writeSSEEvent(w, flusher, ev.Seq, string(ev.Type), ev); err != nil {
				return
			}
			lastSeq = max(lastSeq, ev.Seq)
		case repos := <-updates:
			setRepos(repos)
		case ev := <-repoCh:
			if err := writeSSEEvent(w, flusher, 0, string(ev.Type), ev); err != nil {
				return
			}
		case <-ping.C:
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func numstatDelay(last time.Duration) time.Duration {
	return max(time.Second, 3*last)
}

func (a *API) watchEventsRepo(ctx context.Context, repoRoot string, repoCh chan<- model.Event) {
	hub := a.watchHub()
	res, err := hub.Watch(ctx, repoRoot, 0)
	if err != nil {
		return
	}
	changes := make(chan struct{}, 1)
	if a.Harness != nil && a.Harness.db != nil {
		done := make(chan struct{})
		defer func() { close(changes); <-done }()
		go func() {
			defer close(done)
			timer := time.NewTimer(numstatDelay(0))
			defer timer.Stop()
			waiting := true
			var last time.Duration
			for {
				select {
				case <-ctx.Done():
					return
				case _, open := <-changes:
					if !open {
						return
					}
					if !waiting {
						waiting = true
						timer.Reset(numstatDelay(last))
					}
				case <-timer.C:
					waiting = false
					start := time.Now()
					a.Harness.refreshNumstat(repoRoot)
					last = time.Since(start)
				}
			}
		}()
	}
	version := res.Version
	previous := res.state
	previousTree, _ := stagedTree(repoRoot)
	for {
		next, err := hub.Watch(ctx, repoRoot, version)
		if err != nil {
			return
		}
		if next.Version != version {
			version = next.Version
			if next.Changed {
				if len(next.Paths) > 0 && a.Harness != nil && a.Harness.DB() != nil {
					if workspace, e := a.Harness.DB().WorkspaceAtPath(repoRoot); e == nil {
						data, _ := json.Marshal(map[string]any{"workspaceId": workspace.ID, "paths": next.Paths})
						select {
						case repoCh <- model.Event{Type: "fs.changed", Time: time.Now().UTC(), Data: data}:
						case <-ctx.Done():
							return
						}
					}
				}
				select {
				case changes <- struct{}{}:
				default:
				}
				state, tree := next.state, previousTree
				if state.index != previous.index {
					tree, _ = stagedTree(repoRoot)
				}
				headChanged := state.head != previous.head
				data, _ := json.Marshal(model.RepoChangedEventData{
					Repo:    repoRoot,
					Version: version, HeadChanged: headChanged, GitStateChanged: headChanged || state.status != previous.status || tree != previousTree,
				})
				previous, previousTree = state, tree
				ev := model.Event{
					Type: model.EventRepoChanged,
					Time: time.Now().UTC(),
					Data: data,
				}
				select {
				case repoCh <- ev:
				case <-ctx.Done():
					return
				}
			}
		}
	}
}
