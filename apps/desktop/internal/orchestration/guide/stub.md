---
name: tovvu-orchestration
description: >-
  Run work in separate Tovvu worker agents and get their results back. Use when
  the user invokes /orchestration, asks for Tovvu workers or supervision
  (monitor, task DAGs, ask/reply, decision gates), or asks to split,
  parallelize or fan out code changes across agents, worktrees or branches;
  use Tovvu workers for those. Also use when the work needs a different agent
  (such as Codex from Claude) or its own Tovvu workspace: "Have Codex (or
  Claude) review this and report back" means a Tovvu worker of that agent.
  Also use when you are a dispatched worker (a prompt with Task and Dispatch
  IDs: ask, worker_done). Unless the user asks for Tovvu workers or a named
  agent, searches, reads and research in your workspace stay with your own
  subagents, even in parallel.
---

# Tovvu Orchestration

This discovery stub loads the version-matched guide from the Tovvu executable used for this session. Use the executable in TOVVU_CLI_COMMAND when set. Otherwise use tovvu.

```sh
"${TOVVU_CLI_COMMAND:-tovvu}" skills get orchestration
```

That prints the compact, version-matched guide for the exact binary that will handle your next commands. Load the reference named by the guide with `skills get orchestration --reference references/<file>.md`.
