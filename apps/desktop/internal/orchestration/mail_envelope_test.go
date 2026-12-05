package orchestration

import (
	"strings"
	"testing"
)

func TestMailEnvelopeNamesItsSender(t *testing.T) {
	var delivered []string
	s, _ := newWorkerTestService(t, &delivered)
	if _, _, err := s.Run(t.Context(), "owner", "orchestration.worker-start", Flags{"spec": "docs"}); err != nil {
		t.Fatal(err)
	}
	s.WorkerEvent("docs", "idle", "Checked the links.")
	if len(delivered) != 1 {
		t.Fatalf("expected one escalation, got %q", delivered)
	}
	lines := strings.SplitN(delivered[0], "\n", 3)
	if lines[0] != "[Hunklo mail · escalation] Worker finished its turn without a report" || !strings.HasPrefix(lines[1], "From: docs · Run: ") {
		t.Fatalf("unexpected envelope head: %q", lines[:2])
	}
}
