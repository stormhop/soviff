---
title: Git worktrees & lifecycle
description: Create, automate, sleep, archive and clean up Git worktrees in Soviff.
---

Every workspace in Soviff is either your main checkout or an isolated Git worktree, allowing multiple coding agents to edit different branches in parallel without stepping on each other.

## Creating a workspace (`⌘N`)

Choose between three creation modes:

- **Smart** — Automatically derives a clean slug and `soviff/<slug>-<id>` branch from your prompt.
- **Branch** — Pick an existing local or remote branch to check out into a worktree.
- **Name** — Specify the exact workspace and branch name explicitly.

## Setup and shared files

- Place setup and archive scripts in [`soviff.yaml`](/docs/reference/soviff-yaml/). Soviff prompts you to trust the hooks before running them.
- Add ignored files (such as `.env.local`) to `.worktreeinclude` so every new worktree receives them automatically.
- Configure shared directories per project in **Project Settings → Worktrees**.

## Sleep, Archive and cleanup

- **Sleep** frees memory and pauses background watchers while keeping the worktree ready to wake in one click.
- **Archive** runs your archive hook and removes the worktree directory while preserving the Git branch.
- **Delete** checks for uncommitted or unpushed changes before removing a tree.
- Daily automatic cleanup and disk inspection live in **Resource Manager** and **Settings → Workspaces**.
