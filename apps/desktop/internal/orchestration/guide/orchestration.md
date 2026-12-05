---
name: hunklo-orchestration
description: >-
  Run work in separate Hunklo worker agents and get their results back. Use when
  the user invokes /hunklo-orchestration, asks for Hunklo workers or supervision
  (monitor, task DAGs, ask/reply, decision gates), or asks to split,
  parallelize or fan out code changes across agents, worktrees or branches;
  use Hunklo workers for those. Also use when the work needs a different agent
  (such as Codex from Claude) or its own Hunklo workspace: "Have Codex (or
  Claude) review this and report back" means a Hunklo worker of that agent.
  Also use when you are a dispatched worker (a prompt with Task and Dispatch
  IDs: ask, worker_done). Unless the user asks for Hunklo workers or a named
  agent, searches, reads and research in your workspace stay with your own
  subagents, even in parallel.
---

# Hunklo orchestration

If your prompt has a preamble with Task and Dispatch IDs, you are a worker:
follow the preamble. To ask your coordinator, run `ask`, then end your turn;
Hunklo wakes you with the answer.

## Recipe

Use the executable in `HUNKLO_CLI_COMMAND` for every `hunklo` command below.

Write multiline text to a file with your file tool, then pass that file: --body-file, --spec-file, git commit -F, gh ... --body-file.
Never use heredocs (<<) or here-strings (<<<); they can hang the shell.
If send, reply or worker-start fails, do only what the CLI prints and keep that file unchanged. Never retry on your own or with a new ID.

```text
hunklo orchestration worker-start --spec "<task>" --worktree current --agent <agent>
```

- Start independent workers at the same time, up to about 4 at once, and
  start the rest as those return. Separate tool calls often run one after
  another, so start each group from one shell command: load
  `references/parallel-start.md` for the POSIX form.
  Then **end your turn**. "Report back" and
  "tell me when it's done" still mean end your turn; Hunklo wakes you and you
  report then.
- If a receipt has `next`, follow it. When Hunklo has nothing for you, end your
  turn.
- Use `--worktree current` for the current workspace or an existing workspace selector. Use a new Git worktree only when the user asks or sharing would conflict. Use `--worktree new-child --name <short-name>` to nest it under yours or `--worktree new-top-level` for one with no parent. Folder projects use the current or another existing workspace.
- Select the agent named by the user, otherwise the agent you are running as. Workers run as Codex or Claude chats.
- Add `--model` only if the user named one.
- If `worker-start` fails, do not rerun it; inspect the error and Dispatch ID, then load
  `references/recovery-and-cleanup.md`.
- To talk to a worker, use
  `hunklo orchestration send --to dispatch:<dispatch_id> --subject "<topic>" --body "<message>"`
  in any state: a working worker gets it when its current turn ends; add
  `--interrupt` to stop a busy supported chat worker's (Claude/Codex) current
  turn so the message arrives as its next turn after previously queued prompts. A settled worker gets a follow-up Task and reports with `worker_done`.
- One-way handoff: `hunklo worktree create --name <name> --parent none --agent <agent> --prompt "<brief>" --json`.

Never:

- Poll or run watch scripts: a script's plain `check` takes your mail, so it is
  hidden from you and Hunklo has nothing to wake you with. Hunklo wakes you.
- Steer through an unrelated chat. Use `send` to steer a worker and `worker-read --dispatch <dispatch_id>` to read its recent output.
- Make checkouts yourself; let `worker-start` create a worker's workspace.

## When Hunklo wakes you

- In a chat, each message arrives whole as its own message: act on it. A wake
  that names a `check` command means run that command. Answer a question with
  `hunklo orchestration reply --id <message_id> --body "<answer>"` when the answer
  follows from the task or the user's instructions; otherwise ask the user first.
- An `escalation` with `stopReason` means the worker stopped without
  `worker_done`: for `lost`, inspect `worker-show` first — the original agent
  may still be running, and `unverifiable` liveness does not authorize sending
  mail or retrying (report the uncertainty instead); for `exited`, process exit
  is confirmed — stop if needed, then retry it or tell the user; for other stop
  reasons, steer it with `send`, stop and retry it, or tell the user.
- A `worker_done` settles its Task; never mark a reported failure completed.
- When every worker has settled, report to the user per Task: outcome,
  evidence, open blockers.
- Lost track? `hunklo orchestration inbox --run <run_id> --limit 50`
  shows mail `check` already handled.

When auto-close is enabled, completed idle workers close after two minutes. A worker marked Keep open stays in the user’s workspace. Follow any `next` action from `worker-list`.
`send` reopens a closed worker when you need it again.
Start a worker in your workspace with `--keep-open` when the user will keep using
its chat after it reports: they want to watch it or talk to it. To keep one already
started, run
`hunklo orchestration worker-keep-open --dispatch <dispatch_id>`.

## Task spec

Make each spec self-contained: the target, the change, constraints, what the
worker may edit, and the evidence that proves it is done. Say what the
deliverable is. A failing command or check the worker runs is a result to
report (succeeded), not a failed Task, unless it keeps the worker from
finishing. A Task that succeeds unblocks its dependents even when its report
lists problems; if a later Task should start only on good results, start it
yourself after reading the report instead of making it depend on this one.
Send fixes to a worker unless the user gave them to you.

Fetch this guide once. Summarize the worker's evidence; rerun checks only for a
gap or contradiction.

## Safety

Silence, a timeout, or `unverifiable` liveness alone never proves exit or authorizes
autonomous recovery. For explicit user cancellation or assignment abandonment,
load `references/recovery-and-cleanup.md`: requesting a guarded stop or fencing an
assignment does not prove its agent stopped.

## References

`hunklo skills get hunklo-orchestration --reference references/<file>.md`

| Situation | Reference |
| --- | --- |
| Task DAGs, several Runs | references/coordinator-loop.md |
| Messages and decisions | references/messaging-and-gates.md |
| A failed or unknown worker | references/recovery-and-cleanup.md |
| How a worker ends | references/worker-teardown.md |
| Several independent workers | references/parallel-start.md |
| Chat placement | references/low-level-topology.md |
