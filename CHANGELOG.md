# Changelog

## [Unreleased]

### Added

- Browse and search models from the selected CLI or API connection directly in a conversation or in Providers.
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
