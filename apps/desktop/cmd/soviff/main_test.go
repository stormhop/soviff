package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	_ "modernc.org/sqlite"
)

func TestCLIProcess(t *testing.T) {
	if os.Getenv("SOVIFF_TEST_CLI") != "1" {
		return
	}
	for i, s := range os.Args {
		if s == "--" {
			os.Args = append([]string{"soviff"}, os.Args[i+1:]...)
			main()
			os.Exit(0)
		}
	}
}
func TestOfflineHelpDoesNotStartWorkersOrReadSpecFiles(t *testing.T) {
	t.Setenv("SOVIFF_RUNTIME_SOCKET", filepath.Join(t.TempDir(), "absent"))
	for args, needle := range map[string]string{
		"help": "orchestration", "--help": "orchestration", "orchestration --help": "run-show",
		"orchestration help": "worker-start", "help orchestration worker-start": "--spec-file",
		"orchestration worker-start --help": "--role", "orchestration worker-start --spec-file absent --help --json": "--deps",
		"orchestration task-create -h": "--task-title",
	} {
		got := run(strings.Fields(args))
		if !got.OK || !strings.Contains(got.Result.(string), needle) {
			t.Fatalf("%s: %+v", args, got)
		}
	}
	if got := run([]string{"orchestration", "worker-start", "--spec", "help", "--unknown", "1"}); got.OK || got.Error.Code != "invalid_argument" {
		t.Fatal(got)
	}
}

func TestCommandsOnRuntimeSocket(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	db, e := sql.Open("sqlite", filepath.Join(home, "test.db"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, e = db.Exec(orchestration.Schema); e != nil {
		t.Fatal(e)
	}
	var n atomic.Int64
	var approvals atomic.Bool
	service := orchestration.New(db, orchestration.Host{
		Options: func() orchestration.Options {
			return orchestration.Options{Enabled: true, Maximum: 2, Approve: approvals.Load()}
		},
		Create: func(context.Context, string, orchestration.Flags) (string, string, error) {
			return "worker-" + string(rune('a'+n.Add(1)-1)), "workspace", nil
		},
		Deliver: func(string, string, bool) error { return nil },
		Inspect: func(string, int) (any, error) { return []string{"worker output"}, nil },
		Stop:    func(string) error { return nil }, Release: func(string) error { return nil }, Approve: func(string, string, string) error { return nil },
		Worktree: func(_ context.Context, caller, cmd string, f orchestration.Flags) (any, error) {
			return map[string]string{"command": cmd, "caller": caller}, nil
		},
	})
	rt, e := orchestration.Listen(home, service.Run)
	if e != nil {
		t.Fatal(e)
	}
	defer rt.Close()
	if runtime.GOOS == "windows" {
		if !strings.HasPrefix(rt.Path, `\\.\pipe\soviff-`) {
			t.Fatal(rt.Path)
		}
	} else if st, e := os.Stat(rt.Path); e != nil || st.Mode().Perm() != 0600 {
		t.Fatal(st, e)
	}
	token := func(id string) string { return strings.TrimPrefix(rt.Environment(id)[2], "SOVIFF_CALLER_TOKEN=") }
	owner := token("owner")
	worker := token("worker-a")
	invoke := func(caller, code string, args ...string) json.RawMessage {
		t.Helper()
		cmd := exec.Command(os.Args[0], append([]string{"-test.run=^TestCLIProcess$", "--"}, append(args, "--json")...)...)
		cmd.Env = append(os.Environ(), "GORACE=atexit_sleep_ms=0", "SOVIFF_TEST_CLI=1", "SOVIFF_RUNTIME_SOCKET="+rt.Path, "SOVIFF_CALLER_TOKEN="+caller)
		out, err := cmd.CombinedOutput()
		var receipt struct {
			OK     bool
			Result json.RawMessage
			Error  *orchestration.Failure
		}
		if e := json.Unmarshal(out, &receipt); e != nil {
			t.Fatalf("%v: invalid JSON: %s (%v)", args, out, e)
		}
		if code == "" {
			if err != nil || !receipt.OK {
				t.Fatalf("%v: %s (%v)", args, out, err)
			}
		} else if err == nil || receipt.OK || receipt.Error == nil || receipt.Error.Code != code {
			t.Fatalf("%v: expected %s, got %s", args, code, out)
		}
		return receipt.Result
	}
	orch := func(caller string, args ...string) json.RawMessage {
		t.Helper()
		return invoke(caller, "", append([]string{"orchestration"}, args...)...)
	}
	field := func(data json.RawMessage, key string) string {
		t.Helper()
		var obj map[string]any
		if json.Unmarshal(data, &obj) != nil {
			t.Fatal(string(data))
		}
		v, _ := obj[key].(string)
		if v == "" {
			t.Fatalf("missing %s: %s", key, data)
		}
		return v
	}
	invoke("", "", "status")
	for _, cmd := range []string{"current", "list", "ps", "show", "create", "set", "rm"} {
		if field(invoke(owner, "", "worktree", cmd), "command") != cmd {
			t.Fatal(cmd)
		}
	}
	for _, opts := range [][]string{nil, {"--reference", "references/coordinator-loop.md"}, {"--full"}} {
		invoke("", "", append([]string{"skills", "get", "orchestration"}, opts...)...)
	}
	invoke("forged", "invalid_caller", "orchestration", "worker-list")
	invoke(owner, "invalid_argument", "orchestration", "worker-start", "--on", "other")
	run := field(orch(owner, "run-create", "--objective", "Test orchestration"), "runId")
	if field(orch(owner, "run-show", "--run", run), "runId") != run {
		t.Fatal("unexpected run")
	}
	invoke(token("unrelated"), "not_found", "orchestration", "run-show", "--run", run)
	spec := filepath.Join(home, "spec")
	if e = os.WriteFile(spec, []byte("Review schema"), 0600); e != nil {
		t.Fatal(e)
	}
	task := field(orch(owner, "task-create", "--spec-file", spec, "--task-title", "Schema", "--run", run), "taskId")
	dep := field(orch(owner, "task-create", "--spec", "Publish", "--depends-on", task), "taskId")
	if rows := string(orch(owner, "task-list", "--ready", "--brief")); strings.Contains(rows, dep) {
		t.Fatal(rows)
	}
	dispatch := field(orch(owner, "worker-start", "--task", task, "--worktree", "current", "--agent", "codex"), "dispatchId")
	orch(owner, "worker-list")
	orch(owner, "worker-show", "--dispatch", dispatch)
	orch(owner, "worker-read", "--dispatch", dispatch, "--limit", "1")
	orch(owner, "worker-keep-open", "--dispatch", dispatch)
	orch(owner, "dispatch-show", "--task", task, "--preamble")
	orch(owner, "send", "--to", "dispatch:"+dispatch, "--subject", "Update", "--body-file", spec, "--interrupt")
	question := field(orch(worker, "ask", "--question", "Proceed?", "--options", "yes,no"), "messageId")
	orch(owner, "reply", "--id", question, "--body", "yes")
	orch(worker, "check", "--run", run)
	orch(worker, "inbox", "--limit", "10")
	gate := field(orch(owner, "gate-create", "--task", dep, "--question", "Publish?", "--options", "yes,no"), "gateId")
	orch(owner, "gate-resolve", "--id", gate, "--resolution", "yes")
	orch(owner, "gate-resolve", "--id", gate, "--resolution", "yes")
	invoke(owner, "answer_conflict", "orchestration", "gate-resolve", "--id", gate, "--resolution", "no")
	invoke(owner, "permission", "orchestration", "approve", "--dispatch", dispatch, "--prompt", "p")
	approvals.Store(true)
	orch(owner, "approve", "--dispatch", dispatch, "--prompt", "p", "--reason", "Allowed by user")
	orch(owner, "deny", "--dispatch", dispatch, "--prompt", "q", "--reason", "Outside the task")
	done := []string{"send", "--to", "coordinator", "--type", "worker_done", "--body", "Verified", "--task-id", task, "--dispatch-id", dispatch, "--outcome", "succeeded"}
	orch(worker, done...)
	invoke(worker, "dispatch_inactive", append([]string{"orchestration"}, done...)...)
	if rows := string(orch(owner, "task-list", "--ready")); !strings.Contains(rows, dep) {
		t.Fatal(rows)
	}
	orch(owner, "worker-release", "--dispatch", dispatch)
	follow := field(orch(owner, "send", "--to", "dispatch:"+dispatch, "--body", "Follow up"), "dispatchId")
	orch(owner, "worker-stop", "--dispatch", follow)
	next := field(orch(owner, "worker-start", "--task", dep, "--agent", "claude"), "dispatchId")
	orch(owner, "worker-abandon", "--dispatch", next)
	orch(owner, "task-update", "--id", dep, "--status", "failed", "--result", "Cancelled")
	orch(owner, "reset", "--messages")
	orch(owner, "reset", "--all")
	token("owner")
	invoke(owner, "invalid_caller", "orchestration", "inbox")
}
