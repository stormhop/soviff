---
title: Privacy & local storage
description: How Soviff stores conversations, settings, worktrees and integration tokens on your Mac.
---

Soviff is local-first. There is no Soviff cloud service, no Soviff account and no telemetry.

## Where your data lives

All local application state stays in `~/Library/Application Support/Soviff/`:

- `soviff.db` — SQLite database holding conversations, project preferences, workspace metadata and local usage statistics.
- `worktrees/` — Git worktrees managed by Soviff.
- `agent-runtimes/` — Managed copies of agent CLIs if you choose to install them from **Settings → Providers**.
- `chat-attachments/`, `chat-handoffs/`, `setup-logs/` — Attachments, agent handoff snapshots and `soviff.yaml` hook logs.

## Credentials and secrets

- **Coding agents** — Codex, Claude Code and Antigravity run as local CLIs using their own sign-ins and plans. Soviff does not proxy or store your model traffic on a remote server.
- **Integrations** — GitHub, GitLab and Jira personal tokens are stored in the **macOS Keychain**, or Soviff can reuse your existing `gh` / `glab` CLI authentication.

## Offline behavior

Git review, inline diff editing, hunk staging, commits, Git Graph, Monaco editing, daemon terminals and localhost browser preview work completely offline. Network requests only go to the coding agent CLIs you invoke and the Git/issue hosts you explicitly connect.
