package provider

import (
	"context"
	"encoding/json"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type goalSink struct {
	mu    sync.Mutex
	goals []*model.ThreadGoal
	texts []string
}

func (s *goalSink) RemoteID(string)                  {}
func (s *goalSink) ItemStarted(model.Item)           {}
func (s *goalSink) ItemDelta(_, _, _ string)         {}
func (s *goalSink) ApprovalRequested(model.Approval) {}
func (s *goalSink) ApprovalResolved(_, _ string)     {}
func (s *goalSink) UsageUpdated(string, model.Usage) {}
func (s *goalSink) Error(_, _, _, _ string)          {}
func (s *goalSink) ItemCompleted(item model.Item) {
	var payload model.MessagePayload
	if item.Kind == model.ItemAssistantMessage && json.Unmarshal(item.Payload, &payload) == nil {
		s.mu.Lock()
		s.texts = append(s.texts, item.TurnID+": "+payload.Text)
		s.mu.Unlock()
	}
}
func (s *goalSink) GoalUpdated(goal *model.ThreadGoal) {
	s.mu.Lock()
	s.goals = append(s.goals, goal)
	s.mu.Unlock()
}
func (s *goalSink) last() *model.ThreadGoal {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.goals) == 0 {
		return nil
	}
	return s.goals[len(s.goals)-1]
}
func (s *goalSink) answers() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return strings.Join(s.texts, "\n")
}

func openGoalSession(t *testing.T) (*codexAppSession, *goalSink) {
	t.Helper()
	binary := filepath.Join(t.TempDir(), "fakeagent")
	if runtime.GOOS == "windows" {
		binary += ".exe"
	}
	if out, err := exec.Command("go", "build", "-o", binary, "../../cmd/fakeagent").CombinedOutput(); err != nil {
		t.Fatalf("build fakeagent: %v %s", err, out)
	}
	sink := &goalSink{}
	session, err := NewFakeAdapter().Open(context.Background(), SessionConfig{Workspace: t.TempDir(), Binary: binary}, sink)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = session.Close() })
	return session.(*codexAppSession), sink
}

func TestCodexGoalKeepsOneTurnUntilItIsComplete(t *testing.T) {
	session, sink := openGoalSession(t)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := session.SendTurn(ctx, TurnInput{TurnID: "local", Goal: &GoalStart{Objective: "Ship it"}}); err != nil {
		t.Fatal(err)
	}
	for _, step := range []string{"1", "2", "3"} {
		if !strings.Contains(sink.answers(), "local: Echo: Goal step "+step) {
			t.Fatalf("step %s is missing from the turn: %q", step, sink.answers())
		}
	}
	if goal := sink.last(); goal == nil || goal.Status != model.GoalComplete || goal.Objective != "Ship it" || goal.TokensUsed == 0 {
		t.Fatalf("goal = %+v", goal)
	}
	first, err := session.chatTurnID("local", session.remoteThreadID)
	if err != nil || first != "turn-1" {
		t.Fatalf("rollback turn = %q %v", first, err)
	}
	last, err := session.lastChatTurnID("local", session.remoteThreadID)
	if err != nil || last != "turn-3" {
		t.Fatalf("fork turn = %q %v", last, err)
	}
	if err := session.SendTurn(ctx, TurnInput{TurnID: "next", Prompt: "hello"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sink.answers(), "next: Echo: hello") {
		t.Fatalf("answers = %q", sink.answers())
	}
}

func TestCodexGoalPausesOnStopAndResumes(t *testing.T) {
	session, sink := openGoalSession(t)
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- session.SendTurn(ctx, TurnInput{TurnID: "local", Goal: &GoalStart{Objective: "slow work"}})
	}()
	deadline := time.Now().Add(5 * time.Second)
	for {
		session.mu.Lock()
		started := session.remoteTurnID != ""
		session.mu.Unlock()
		if started {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("goal turn did not start")
		}
		time.Sleep(5 * time.Millisecond)
	}
	stop()
	if err := <-done; err != context.Canceled {
		t.Fatalf("stopped turn error = %v", err)
	}
	if goal := sink.last(); goal == nil || goal.Status != model.GoalPaused {
		t.Fatalf("stopped goal = %+v", goal)
	}
	resume, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := session.SendTurn(resume, TurnInput{TurnID: "resumed", Goal: &GoalStart{Resume: true}}); err != nil {
		t.Fatal(err)
	}
	if goal := sink.last(); goal == nil || goal.Status != model.GoalComplete || goal.Objective != "slow work" {
		t.Fatalf("resumed goal = %+v", goal)
	}
	if err := session.StopGoal(resume, true); err != nil {
		t.Fatal(err)
	}
	if goal := sink.last(); goal != nil {
		t.Fatalf("cleared goal = %+v", goal)
	}
}

func TestCodexGoalReportsMissingContinuation(t *testing.T) {
	previous := codexGoalWait
	codexGoalWait = 30 * time.Millisecond
	t.Cleanup(func() { codexGoalWait = previous })
	session := &codexAppSession{turnDone: make(chan error, 1), goal: &model.ThreadGoal{Objective: "x", Status: model.GoalActive}}
	if session.continueGoal("failed") {
		t.Fatal("a failed turn must end the run")
	}
	if !session.continueGoal("completed") {
		t.Fatal("an active goal must keep the run open")
	}
	select {
	case err := <-session.turnDone:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the run stayed open without a new provider turn")
	}
}

func TestPromptGoalFollowsClaudeReports(t *testing.T) {
	sink := &goalSink{}
	goal := &promptGoal{}
	if goal.claudeReport(sink, "Regular answer") {
		t.Fatal("a regular answer is not a goal report")
	}
	if !goal.claudeReport(sink, "Goal set: write tests") || sink.last().Status != model.GoalActive || sink.last().Objective != "write tests" {
		t.Fatalf("goal = %+v", sink.last())
	}
	goal.finish(sink, context.Canceled)
	if sink.last().Status != model.GoalPaused {
		t.Fatalf("stopped goal = %+v", sink.last())
	}
	goal.claudeReport(sink, "Goal set: write tests")
	goal.finish(sink, nil)
	if sink.last().Status != model.GoalComplete {
		t.Fatalf("finished goal = %+v", sink.last())
	}
	if !goal.claudeReport(sink, "Goal cleared: write tests") || sink.last() != nil {
		t.Fatalf("cleared goal = %+v", sink.last())
	}
}

func TestClaudeGoalReasonDropsHookPrefix(t *testing.T) {
	content, _ := json.Marshal([]claudeBlock{{Type: "text", Text: "Stop hook feedback:\n[write tests]: two tests fail"}})
	if got := claudeGoalReason(claudeMessage{Content: content}); got != "two tests fail" {
		t.Fatalf("reason = %q", got)
	}
}
