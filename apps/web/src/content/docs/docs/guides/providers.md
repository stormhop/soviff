---
title: Providers, accounts & quotas
description: Connect Codex, Claude Code and Antigravity CLIs, manage accounts and monitor 5-hour and weekly limits.
---

Soviff runs the coding agent CLIs installed on your Mac with their own sign-ins and plans—there are no Soviff cloud keys or token markups.

## Supported local CLIs

- **Codex** (`codex app-server`) — ChatGPT plan or CLI login, effort levels and saved reset tracking.
- **Claude Code** (`stream-json`) — Claude plan login, approvals, subagents and background commands.
- **Antigravity** (`agy acp`) — Google, Gemini Enterprise, Gemini API key or Google Agent Platform login with unified timeline cards.

If a CLI isn’t installed yet, Soviff can install and update its own managed copy inside `~/Library/Application Support/Soviff/agent-runtimes/` from **Settings → Providers**.

## One composer for all three

Switch models, reasoning effort and speed modes from one searchable model picker. Each chat keeps its own history, editable message queue and provider session. You can also **Fork** a chat into a split pane or **Hand off** its state to another provider.

## Quotas and forecasts

The workspace header (or pinned status bar) tracks 5-hour and weekly usage windows for up to three providers:

- Click the percentages to toggle **Remaining** vs **Used**.
- Expand a provider to view all windows, reset countdowns, steady-pace markers and estimated time to exhaustion.
- Pin a specific model group or window, or let Soviff automatically highlight the lowest remaining window.
