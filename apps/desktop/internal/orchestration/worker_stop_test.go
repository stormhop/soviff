package orchestration

import (
	"errors"
	"testing"
)

func TestWorkerStopKeepsConfirmation(t *testing.T) {
	for _, timing := range []string{"during", "after", "ok"} {
		t.Run(timing, func(t *testing.T) {
			var delivered []string
			s, db := newWorkerTestService(t, &delivered)
			started, _, err := s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"spec": "worker"})
			if err != nil {
				t.Fatal(err)
			}
			dispatch := started.(Record).str("dispatchId")
			s.host.Stop = func(thread string) error {
				if timing != "after" {
					s.WorkerEvent(thread, "stopped", "Stopped by user")
				}
				if timing == "ok" {
					return nil
				}
				return errors.New("Worker is still stopping")
			}
			_, _, err = s.Run(t.Context(), "owner", "orchestration.worker-stop", Flags{"dispatch": dispatch})
			if (err != nil) != (timing == "after") {
				t.Fatal(err)
			}
			if timing == "after" {
				s.WorkerEvent("worker", "stopped", "Stopped by user")
			}
			var status, task string
			if err := db.QueryRow("SELECT d.status,t.status FROM orch_dispatches d JOIN orch_tasks t ON d.taskId=t.id WHERE d.id=?", dispatch).Scan(&status, &task); err != nil {
				t.Fatal(err)
			}
			if status != "stopped" || task != "ready" {
				t.Fatal(status, task)
			}
		})
	}
}
