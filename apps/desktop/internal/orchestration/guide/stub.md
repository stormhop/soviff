---
name: soviff-orchestration
description: >-
  Run work in separate Soviff worker agents and get their results back. Use when
  the user invokes /orchestration, asks for Soviff workers or supervision
  (monitor, task DAGs, ask/reply, decision gates), or asks to split,
  parallelize or fan out code changes across agents, worktrees or branches;
  use Soviff workers for those. Also use when the work needs a different agent
  (such as Codex from Claude) or its own Soviff workspace: "Have Codex (or
  Claude) review this and report back" means a Soviff worker of that agent.
  Also use when you are a dispatched worker (a prompt with Task and Dispatch
  IDs: ask, worker_done). Unless the user asks for Soviff workers or a named
  agent, searches, reads and research in your workspace stay with your own
  subagents, even in parallel.
---

# Soviff Orchestration

This discovery stub loads the version-matched guide from the Soviff executable used for this session. Use the executable in SOVIFF_CLI_COMMAND when set. Otherwise use soviff.

```sh
"${SOVIFF_CLI_COMMAND:-soviff}" skills get orchestration
```

That prints the compact, version-matched guide for the exact binary that will handle your next commands. Load the reference named by the guide with `skills get orchestration --reference references/<file>.md`.
