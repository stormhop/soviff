package api

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

type heldSteerAdapter struct {
	*scriptAgent
	accepted chan string
	release  chan error
}

type heldSteerSession struct {
	provider.Session
	adapter *heldSteerAdapter
}

func (a *heldSteerAdapter) Open(ctx context.Context, cfg provider.SessionConfig, sink provider.Sink) (provider.Session, error) {
	inner, err := a.scriptAgent.Open(ctx, cfg, sink)
	return &heldSteerSession{inner, a}, err
}

func (s *heldSteerSession) Steer(ctx context.Context, input provider.TurnInput) error {
	s.adapter.accepted <- "steer " + input.Prompt
	select {
	case err := <-s.adapter.release:
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}

func TestSteerDeliversQueuedMessageOnce(t *testing.T) {
	for _, action := range []string{"plain", "complete", "repeat", "edit", "remove", "clear", "rejected", "unconfirmed"} {
		t.Run(action, func(t *testing.T) {
			path := repo(t)
			h := NewHarness(&Store{Dir: t.TempDir()})
			defer h.Close()
			active, finish := make(chan struct{}), make(chan struct{})
			release := make(chan error, 4)
			end := sync.OnceFunc(func() { close(finish) })
			defer end()
			accepted := make(chan string, 8)
			p := installScriptAgent(t, h, func(ctx context.Context, cfg provider.SessionConfig, input provider.TurnInput, sink provider.Sink) error {
				if input.Prompt == "first" {
					close(active)
					select {
					case <-finish:
					case <-ctx.Done():
						return ctx.Err()
					}
				} else {
					accepted <- "turn " + input.Prompt
				}
				scriptReply(sink, input.TurnID, "ok")
				return nil
			})
			h.adapters["fake"] = &heldSteerAdapter{h.adapters["fake"].(*scriptAgent), accepted, release}
			first, err := h.SendThread(ThreadSendRequest{Repo: path, Provider: p.ID, Prompt: "first"})
			if err != nil {
				t.Fatal(err)
			}
			<-active
			id := first.Thread.ID
			queued, err := h.SendThread(ThreadSendRequest{Repo: path, ID: id, Provider: p.ID, Prompt: "once", Delivery: "queue"})
			if err != nil || len(queued.Queue) != 1 {
				t.Fatal(queued.Queue, err)
			}
			qid := queued.Queue[0].ID
			result := make(chan error, 1)
			go func() { result <- h.SteerQueued(t.Context(), id, qid) }()
			if call := <-accepted; call != "steer once" {
				t.Fatal(call)
			}
			wait := func(ready func(ThreadSnapshot) bool) ThreadSnapshot {
				t.Helper()
				deadline := time.Now().Add(4 * time.Second)
				for {
					snap, err := h.db.GetThread(id)
					if err != nil {
						t.Fatal(err)
					}
					if ready(snap) {
						return snap
					}
					if time.Now().After(deadline) {
						t.Fatal(snap.Thread.Status, snap.Queue)
					}
					time.Sleep(5 * time.Millisecond)
				}
			}
			completed := func(snap ThreadSnapshot) bool { return snap.Thread.Status == model.ThreadCompleted }
			switch action {
			case "complete", "rejected":
				end()
				wait(completed)
			case "repeat":
				if err := h.SteerQueued(t.Context(), id, qid); err == nil {
					t.Fatal("a second steer was accepted")
				}
			case "edit":
				if err := h.UpdateChatQueue(id, qid, "revised", nil); err == nil {
					t.Fatal("a message was edited while being sent")
				}
			case "remove":
				if err := h.RemoveQueueItem(qid); err == nil {
					t.Fatal("a message was removed while being sent")
				}
			case "clear":
				if err := h.ClearQueue(id); err != nil {
					t.Fatal(err)
				}
			}
			want := 0
			switch action {
			case "rejected":
				release <- errors.New("The active turn changed")
				want = 1
			case "unconfirmed":
				release <- context.DeadlineExceeded
			default:
				release <- nil
			}
			err = <-result
			if (err != nil) != (action == "unconfirmed") {
				t.Fatal(err)
			}
			end()
			if action == "unconfirmed" {
				snap := wait(completed)
				if len(snap.Queue) != 1 || snap.Queue[0].State != model.QueueReturned || snap.Queue[0].ReturnError != model.UnconfirmedDelivery {
					t.Fatal(snap.Queue)
				}
				return
			}
			snap := wait(func(snap ThreadSnapshot) bool {
				return completed(snap) && len(snap.Queue) == 0 && len(snap.Turns) == want+1
			})
			var texts []string
			for _, item := range snap.Items {
				if item.Kind == model.ItemUserMessage {
					var payload model.MessagePayload
					if err := json.Unmarshal(item.Payload, &payload); err != nil {
						t.Fatal(err)
					}
					texts = append(texts, payload.Text)
				}
			}
			if strings.Join(texts, ",") != "first,once" || len(accepted) != want {
				t.Fatal(texts, len(accepted))
			}
		})
	}
}

func TestInterruptedSteerReturnsAfterRestart(t *testing.T) {
	st := &Store{Dir: t.TempDir()}
	h := NewHarness(st)
	th, _, err := h.db.CreateThread(model.Thread{ID: "chat", Status: model.ThreadStopped})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = h.db.EnqueueMessage(model.QueuedMessage{ID: "message", ThreadID: th.ID, Prompt: "text"}); err != nil {
		t.Fatal(err)
	}
	if _, err = h.db.ReserveQueuedMessage(th.ID, "message"); err != nil {
		t.Fatal(err)
	}
	h.Close()
	h = NewHarness(st)
	defer h.Close()
	snap, err := h.db.GetThread(th.ID)
	if err != nil || len(snap.Queue) != 1 || snap.Queue[0].State != model.QueueReturned {
		t.Fatal(snap.Queue, err)
	}
}
