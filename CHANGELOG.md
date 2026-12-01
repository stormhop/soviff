# Changelog

## [Unreleased]

### Added

- Choose Default, Read-only or Full access for app-server connections. Default lets the agent edit the project and ask in the conversation before switching branches or running other commands that need extra access.

- Streaming CLI sessions keep conversation context between turns, report tool activity and usage, and can resume after the app restarts.
- Opening a thread link selects its repository. Back and Forward restore the selected thread across repositories.

- Turn summaries show the saved file and line counts. Open a turn to review its additions and deletions in either layout. Undo turn previews the affected turns and files, then restores working files, staging and the provider conversation. A changed branch or HEAD blocks the restore.
- Thread totals follow completed, active turns. Working tree shows local edits, including changes made outside a thread. Review navigation keeps its comparison and the application event stream open.
- Discard a file or hunk in Review or the Changes dock and undo it from the notification. Stage and unstage actions also offer Undo. Each Undo notification closes after five seconds. Old checkpoint and discard refs expire after 30 days.
- Attach project files with `@`, diffs, review comments, and images supported by the selected provider. The composer shows provider capabilities, live usage and the server queue. The server enforces the 64 KB turn limit across the prompt and its attachments.
- Follow live tool groups, collapsed reasoning, plans and approval decisions in the timeline. Use Enter or Escape on an approval, save an allow rule, or retry a failed turn with its original attachments.
- The sidebar shows unread threads and counts threads awaiting approval. The header opens their approval cards and supports renaming, archiving, and deleting threads with confirmation before removing an isolated worktree.
- Send line comments directly to an agent as a structured review attachment. The commit panel shows upstream divergence alongside fetch and history.
- Manage provider connections, permission rules, project instructions, MCP servers and background notifications in Settings, and inspect shortcuts from the command registry.

- Thread orchestrator with pure state transitions (`Decide`), SQLite-persisted message queue with auto-drain across turns, transient error retries, usage-limit classification with reset time, and server-side slash commands (`/plan`, `/compact`, `/review`, `/test`, `/commit-msg`, `/handoff`).
- Modular frontend state architecture using Zustand stores (`threads`, `workspace`, `review`, `settings`), TanStack Query caching, hash-based routing, a unified command registry driving the command palette, hotkeys, buttons, and native Wails menus, a single `features/git-index` staging module, server-persisted settings, and Vitest unit tests.
- Browse and search models from the selected CLI or API connection directly in a conversation or in Providers. For Codex, choose the reasoning effort and speed reported by the selected model, with its own speed and usage description.
- A shared navigation rail, updated light and dark themes, and redesigned layouts for sessions, diffs, provider setup, and Git dialogs.

- Edit a range of working lines directly in the diff and stage just that correction for the next commit.

- Stage or unstage files and individual text hunks, review the staged diff, commit locally and push to a chosen Git remote and branch from Changes.

- New tasks start in the selected folder on its current branch. Isolated tasks can use a separate worktree. Changes follows the active task into its worktree.
- Open a folder, initialize Git when needed, and configure the first push remote in the app.
- Agent and Changes workspace tabs on the existing Go, Wails v3, and React stack.
- Codex CLI and Claude Code providers with existing CLI authentication and resumable sessions.
- OpenAI Responses, OpenAI-compatible Chat Completions, and Anthropic API agents with local repository file tools and configurable endpoints.
- Provider settings, in-memory API keys, persisted session history, progress events, and cancellation.
- Automatic change refresh after agent runs and editable follow-up tasks from review feedback.
- Harness integration tests and a browser smoke test covering the agent-to-review workflow.

- The native app and development build use the Hunklo Dock icon. The development launcher prepares backend updates while the current window stays open.

- Standalone Wails v3 and React desktop Git review application.
- Local repository picker and recent repository list.
- Working, staged, and merge-base branch comparisons.
- Split and unified diffs with lightweight highlighting.
- Line comments, resolutions, overall summaries, and viewed-file fingerprints saved locally.
- One-click feedback copying and native Markdown export.
- Dark and light themes, file filtering, and keyboard shortcuts.
