<div align="center">

<img src="apps/desktop/packaging/icon.png" alt="Soviff" width="104" height="104">

# Soviff

**The agentic IDE for local coding agents.**<br>
Run Codex, Claude Code and Antigravity side by side in Git worktrees, let a coordinator split the work between them,
then review every diff, fix it in place and ship the commit and pull request from one window. No account, no cloud,
your own CLI sign-ins.

[![Version](https://img.shields.io/badge/version-0.1.0-5865F2)](CHANGELOG.md)
[![Platform](https://img.shields.io/badge/platform-macOS%2015%2B-lightgrey)](#requirements)
[![Go](https://img.shields.io/badge/Go-1.26-00ADD8)](go.work)
[![Status](https://img.shields.io/badge/status-pre--release-orange)](CHANGELOG.md)

**[Build from source](#building-from-source)** · [Features](#features) · [Changelog](CHANGELOG.md)

</div>

## Agent crews

Start a chat with `/soviff-orchestration` and the agent becomes a coordinator. It breaks the task into steps, starts
worker chats for the independent ones, each in its own workspace if you want, and waits for their reports before it
writes the summary. The panel above the composer shows which workers are running, which are done and which tasks are
still queued, with the action each worker is taking right now. Workers inherit the coordinator's permissions, ask you
before risky steps, and close themselves when they finish unless you keep them open.

Limits, nesting depth and auto-close live in **Settings → Orchestration**.

## Why Soviff

- **The agents you already pay for.** Codex (`codex app-server`), Claude Code (stream-json) and Antigravity (`agy acp`)
  run as the CLIs installed on your machine, with their own sign-ins and plans. Soviff can install and update its own
  copies if you prefer.
- **Parallel by default.** Every workspace is a checkout or a Git worktree, and every workspace can hold several chats
  that run turns at the same time, each with its own history, queue and provider session.
- **Review is part of the loop.** Turn results land as diff cards. Open the full diff, edit the working file right in
  it, leave line comments for the agent, then stage, commit and push without switching apps.
- **Know what every agent is doing.** The agent dashboard shows who needs an answer, who is working, who failed and what
  finished in the last 30 minutes. Approve a request, answer a question or stop a turn from one list.
- **Limits in view.** The bottom status bar shows provider quotas. Open it for five-hour and weekly limits, reset times
  and a forecast of when you will run out.
- **Local and private.** Git review, staging and commits work offline. Chats, settings and usage stay in a local SQLite
  database, and integration tokens stay in the macOS Keychain.

---

## Features

**Agents and chat**

- One model picker for Codex, Claude Code and Antigravity with search, reasoning effort and speed modes.
- Permission modes: Ask, Accept edits, Auto and Full access. Approvals, plans and agent questions appear above the
  composer, and requests from background chats wait in the sidebar.
- A message queue you can edit and reorder, history search, rewind, fork into a split pane and hand off to another agent.
- Subagents and background commands of Claude and Codex open from the timeline with live output and can be stopped.
- `@` files, skills, attachments up to 50 MB, dictation and a context ring with the share of the window in use.

**Workspaces**

- New workspace (⌘N) in Smart, Branch or Name mode, with a base branch, parent, agent and first message.
- Setup and archive scripts from `soviff.yaml`, `.worktreeinclude` and shared directories.
- Sleep, archive, restore and delete with a check for local changes, plus daily automatic cleanup.
- A workspace board with status columns, pins and drag and drop.

**Git**

- Source Control with staged and unstaged changes, hunks, stage, discard, commit (⌘⏎), push, pull, fetch and rebase
  with conflict recovery.
- Diffs in Monaco with in-place editing and line notes, a list or tree of changes and a "View all" diff of a group.
- Git Graph with filters, hash search and commit actions: diff, branch, checkout, cherry-pick and revert.
- Pull requests and merge requests from GitHub and GitLab with discussions, checks and per-file diffs, and Jira boards
  linked to workspaces.

**Editor and terminal**

- Monaco editor with autosave and disk-conflict handling. Markdown, CSV, PDF, Mermaid and images have their own views.
- Terminals run in a separate daemon and survive closing the window.
- Palettes for commands (⌘K), anything (⌘J) and files (⌘P), tabs with up to six split panes.

---

## Requirements

- macOS 15 Sequoia or later.
- At least one of [Codex](https://github.com/openai/codex), [Claude Code](https://docs.anthropic.com/en/docs/claude-code)
  or Antigravity (`agy`), or let Soviff install its own copy from **Settings → Providers**.
- Optional: `gh`, `glab` for GitHub and GitLab, `rg` for file search.

There is no public build yet. Build the app from source with the steps below.

---

## Building from source

**Prerequisites**

- Go 1.26.11 or later (pinned by `toolchain` in `go.work`)
- Node.js 22.12+
- Xcode Command Line Tools

**Dev mode** with Vite hot reload and background Go rebuilds:

```bash
git clone https://github.com/stormhop/soviff
cd soviff/apps/desktop/frontend && npm ci && cd ../../..
make dev
```

A new Go build is applied when you quit the dev app with ⌘Q. Use `PORT=5177 make dev` to pick another frontend port.

**Production build**, signed ad hoc:

```bash
make build
make run
```

The app is written to `apps/desktop/build/bin/Soviff.app`.

**Run the checks**: Go tests with the race detector, style checks, Vitest, TypeScript and the Vite build:

```bash
make test
```

| During development                              | Command                                                    |
|-------------------------------------------------|------------------------------------------------------------|
| The API without Wails, for a browser            | `make preview` (opens on `http://127.0.0.1:7421`)          |
| Preview with demo projects                      | `cd apps/desktop && go run ./cmd/preview -fixture demo` |
| TypeScript types from Go models                 | `make types`                                               |
| One browser smoke test                          | `PLAYWRIGHT_MODULE=<path>/playwright node tests/<name>-smoke.cjs` |
| Remove build output                             | `make clean`                                               |

---

## Performance checks

Run `PLAYWRIGHT_MODULE=/path/to/node_modules/playwright make test-perf` on macOS with Git, SQLite, WebKit and Chromium installed. The test creates a temporary profile, 30 projects, a checkout with 50,000 tracked and 10,000 untracked files, and a chat with 20,000 messages. It prints one JSON record per measurement. Times are in milliseconds. Heap and resident memory are in MiB.

For a longer check, run the following command after building the frontend.

```bash
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright PERF_RUNS=30 PERF_CYCLES=100 PERF_SOAK_SECONDS=3600 PERF_STRICT=1 node tests/performance-smoke.cjs
```

The startup measurements use fresh browser contexts and an already running preview server. The first screen is ready when the welcome content appears or the chat field receives focus and accepts typing. The memory check uses Chromium garbage collection and samples the Go preview process separately. During a soak, the test simulates stream disconnects and checks which chats reload. Strict timing checks are intended for a dedicated benchmark machine.

---

## Project layout

```text
apps/desktop/
  main.go                 Window, native menus, dialogs and notifications
  cmd/soviff/             The soviff CLI that agents use for orchestration
  cmd/preview/            The same API over HTTP, for the browser and smoke tests
  cmd/fakeagent/          A scripted agent for tests
  internal/api/           HTTP API, events, Git operations, chat harness and workspaces
  internal/provider/      Codex, Claude Code and Antigravity adapters
  internal/orchestration/ Coordinator, tasks, workers and mailbox
  internal/store/         SQLite storage and the event bus
  frontend/src/           React 19, TypeScript and Tailwind v4
tests/                    Browser smoke tests
```

App data lives in `~/Library/Application Support/Soviff/`.

---

## Contributing

Soviff is in active development ahead of its first public release. Bug reports and ideas are welcome in
[issues](https://github.com/stormhop/soviff/issues) and [discussions](https://github.com/stormhop/soviff/discussions).

---

## License

Not yet licensed for redistribution.
