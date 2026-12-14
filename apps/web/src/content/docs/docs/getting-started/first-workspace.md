---
title: First workspace
description: Open a repository, spin up a Git worktree and start your first agent turn.
---

On first launch, Soviff walks through a five-step setup wizard covering theme and language, default coding agent and permission mode, notifications, GitHub/GitLab/Jira integrations and your first project.

## Opening a project

Click **+** next to **Projects** in the left sidebar to open an existing folder, clone a repository or discover local Git repositories on disk. Ordinary non-Git folders stay plain folders without initializing Git.

## Creating a worktree (`⌘N`)

Press `⌘N` to create an isolated Git worktree:

1. Pick **Smart**, **Branch** or **Name** mode.
2. Choose the base branch and optional parent workspace.
3. Select the agent provider and type your opening prompt.

Soviff previews the exact branch name (`soviff/<slug>-<id>`) and checkout folder before creation, then runs any trusted `soviff.yaml` setup scripts automatically.

## Starting a chat

Type your task in the composer, reference files with `@`, attach files up to 50 MB or start with `/soviff-orchestration` to let a coordinator split the work across multiple worker chats.
