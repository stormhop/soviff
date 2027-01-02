---
title: Privacy & local storage
description: How Tovvu stores conversations, settings, worktrees and integration tokens on your Mac.
---

Tovvu is local-first. There is no Tovvu cloud service, no Tovvu account and no telemetry.

## Where your data lives

All local application state stays in `~/Library/Application Support/Tovvu/`:

- `tovvu.db` — SQLite database holding conversations, project preferences, workspace metadata and local usage statistics.
- `worktrees/` — Git worktrees managed by Tovvu.
- `agent-runtimes/` — Managed copies of agent CLIs if you choose to install them from **Settings → Providers**.
- `logs/tovvu.log` — The app log.
- `chat-attachments/`, `chat-handoffs/`, `setup-logs/` — Attachments, agent handoff snapshots and `tovvu.yaml` hook logs.

## Credentials and secrets

- **Coding agents** — Codex, Claude Code and Antigravity run as local CLIs using their own sign-ins and plans. Tovvu does not proxy or store your model traffic on a remote server.
- **Integrations** — GitHub, GitLab and Jira personal tokens are stored in the **macOS Keychain** or encrypted for your Windows account, or Tovvu can reuse your existing `gh` / `glab` CLI authentication.

## Offline behavior

Files, diffs, commits, Git Graph and terminals work offline. Tovvu uses the network to reach the Git and issue hosts you connect, and to download agent CLIs and updates when you ask for them. The agents connect to their providers themselves.

## Sharing diagnostics

**Export diagnostics** in **Settings → Maintenance** saves a file on your computer. It contains versions and the latest app log, without the path to your home folder and access tokens. Nothing is sent anywhere until you share the file yourself.

## See also

- [Settings for the system](/docs/reference/settings/system/)
- [Approvals and permissions](/docs/guides/chat/approvals/)
