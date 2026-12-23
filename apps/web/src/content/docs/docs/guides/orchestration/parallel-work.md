---
title: "Parallel work"
description: "Choose between one writer, read-only researchers and separate worktrees."
---

| Setup | Who edits | Good for |
| --- | --- | --- |
| One shared folder | One worker at a time | A feature whose parts depend on each other |
| **Read-only research** | Nobody except the coordinator | Audits, comparisons, finding a cause |
| **Separate worktrees** | Each worker, on its own branch | Independent changes |

## One shared folder

The same worker keeps its context from task to task. With two or more slots and a Codex worker, the coordinator can also send researchers to read the code while the writer works.

## Read-only research

Several Codex workers and reviewers read one folder at the same time in a read-only sandbox. The coordinator can use another provider and keeps its own permissions. Network access may be limited, so put the material they need in the folder.

## Separate worktrees

New branches start from the base revision and do not include uncommitted changes. Commit first if the workers need your latest edits. Look at the results in **Changes by branch** and decide what to merge.

## Limits

**Maximum parallel workers** in a team applies to one run. The same setting under **General** applies to the whole app and is 4 by default. Tasks above the limit wait, and the panel shows why.
