---
title: Changelog
description: Notable pre-release milestones in Soviff.
---

## 0.1.0

Soviff is in pre-release ahead of its first public build. Full detailed commit history lives in `CHANGELOG.md` in the [GitHub repository](https://github.com/stormhop/soviff/blob/main/CHANGELOG.md).

### Highlights

- **Agent crews (`/soviff-orchestration`)** — Coordinator chats break work into tasks, launch worker chats across Git worktrees via the `soviff` CLI, show live progress above the composer and inherit coordinator permissions.
- **Three local agent CLIs** — Unified model picker, timeline cards, subagents, background commands, approvals and message queues for Codex (`codex app-server`), Claude Code (`stream-json`) and Antigravity (`agy acp`).
- **Git worktrees & lifecycle** — `⌘N` creation in Smart, Branch or Name mode with live path preview, `soviff.yaml` setup and archive hooks, `.worktreeinclude`, Sleep, Archive, Restore and daily automatic cleanup.
- **In-place diff review & Git Graph** — Editable Monaco inline diff, full-tab **View all** diff with virtualized rendering, line comments sent straight to the agent, hunk staging, `⌘⏎` commit with conflict recovery and full Git Graph.
- **Agent dashboard & Activity** — Cross-project inbox for waiting approvals, active turns, errors and recent results, plus a unified Agents screen for open tabs, closed chats and local disk transcripts.
- **Provider limits & Stats** — Five-hour and weekly quota meters in the workspace header or pinned status bar with spending pace and exhaustion forecasts, plus 7/30/90-day stats with PNG export.
- **GitHub, GitLab & Jira** — PR and MR queues with inline threads and CI checks, GitHub/GitLab issues and Jira sprint boards linked directly to workspaces, authenticated via macOS Keychain or CLI.
- **Editor, daemon terminals & localhost browser** — Monaco views for Markdown, CSV, PDF, Mermaid and images, persistent PTY daemon terminals and a localhost preview with Design Mode element picking.
