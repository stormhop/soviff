---
title: Agent crews & orchestration
description: Coordinate multiple parallel worker chats across Git worktrees with /soviff-orchestration.
---

Start a chat with `/soviff-orchestration` to promote that agent into a coordinator.

## How a crew works

1. The coordinator inspects your codebase and breaks the task into independent steps.
2. Using the bundled `soviff` CLI, it creates tasks and spawns worker chats—each in its own Git worktree if desired.
3. A live dock above the composer shows how many workers are running, completed or queued, along with the current action of each worker.
4. Workers inherit the coordinator’s permission mode, ask you before risky steps and auto-close when finished unless you keep them open.
5. Once every worker reports back through the mailbox, the coordinator writes the final summary and links every resulting diff.

## Configuring limits

Open **Settings → Orchestration** to configure:

- Maximum concurrent workers
- Maximum nesting depth
- Auto-close behavior for completed workers

## Monitoring background activity

Use the **Agent dashboard** to inspect waiting approvals, active turns, errors and results from the last 30 minutes across all projects. You can approve a command, answer a question, jump to a worker session or stop a turn directly from the list.
