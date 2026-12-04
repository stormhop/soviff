---
name: hunklo-orchestration
description: >-
  Run work in separate Hunklo worker agents and get their results back. Use when
  the user invokes /orchestration, asks for Hunklo workers or supervision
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

# Hunklo Orchestration

This discovery stub loads the version-matched guide from the Hunklo executable used for this session. Use the executable in HUNKLO_CLI_COMMAND when set. Otherwise use hunklo.

```sh
"${HUNKLO_CLI_COMMAND:-hunklo}" skills get orchestration
```

That prints the compact, version-matched guide for the exact binary that will handle your next commands. Load the reference named by the guide with `skills get orchestration --reference references/<file>.md`.
