---
title: Changelog
description: Notable changes in Soviff.
---

## 0.1.2

[Download it](/download/) or update in Settings → General. The full list is in [`CHANGELOG.md`](https://github.com/stormhop/soviff/blob/main/CHANGELOG.md).

### Fixed

- **Smooth scrolling is back** in files and diffs on macOS. It could drop to about six frames per second, most of all with several chats open.
- Words, table rows and code that are already on screen no longer flicker while an answer is being written.
- Release notes of an available update are shown in your language, and the update notice opens them directly.
- After an update, Soviff opens your workspace instead of Settings.

## 0.1.1

[Download it](/download/) or update in Settings → General. The full list is in [`CHANGELOG.md`](https://github.com/stormhop/soviff/blob/main/CHANGELOG.md).

### New

- **Jira boards** show your columns, quick filters and swimlanes. Issues open as a full page with comments, time tracking and dates.
- **Start a chat from a Jira issue** in the repository you choose. The issue stays at the top of the chat, where you can change its status and log time.
- **My work** shows the time you logged in Jira by week, with suggestions from your chats.
- **GitHub and GitLab for agents.** Agents can read issues, reviews, diffs and failed job logs without seeing your token.
- **Jump to** (⌘J or Ctrl+J) finds agent sessions started outside Soviff and opens them as chats.

### Changed

- **A calmer sidebar.** Tasks, Activity inbox and Settings are rows in the sidebar, and Tasks opens next to your projects.
- **Chat history** is in the right panel, next to Files and Git.
- **The + button** next to a project starts a chat or a terminal. New worktree is the last item of its menu.
- **Skills** moved to Settings → Agents.
- The Chats panel and the workspace board are gone. Questions and approvals are in Activity inbox, and all sessions are in History.

### Fixed

- A failure in one tab or panel no longer replaces the whole window.
- Changed files show only the agent's edits when it switches branches during a turn.
- A file deleted from disk says so in its tab, and unsaved changes can be saved as the file again.
- Switching between recent chats is about three times faster on macOS, and resizing splits is smooth.
- Self-hosted Jira sites connect and stay available on macOS.
- On Windows, sessions and skills are found in folders with square brackets in the path.

## 0.1.0

The first public beta. [Download it](/download/) for macOS or Windows. Full detailed commit history lives in `CHANGELOG.md` in the [GitHub repository](https://github.com/stormhop/soviff/blob/main/CHANGELOG.md).

### Highlights

- **[Three agents in one window](/docs/guides/providers/).** Codex, Claude Code and Antigravity share one chat with approvals, plans, a message queue, subagents and background commands.
- **[Undo a turn](/docs/guides/chat/history/).** Restore the files and get your message back. Rewind, fork and hand off to another agent.
- **[Agent rules](/docs/guides/chat/agent-rules/).** Block commands and file changes in every permission mode.
- **[Teams](/docs/guides/orchestration/).** A coordinator, a worker and an optional reviewer with separate models, run statistics and recovery.
- **[Workspaces](/docs/guides/workspaces/).** Git worktrees with setup scripts, sleep, archive, automatic cleanup and spaces.
- **[Review in place](/docs/guides/git-and-review/).** Editable diffs, notes for the agent, hunk staging, Git Graph, and merge and finish.
- **[GitHub, GitLab and Jira](/docs/guides/integrations/).** Reviews with discussions and checks, issues, and Jira boards linked to workspaces.
- **[Limits and stats](/docs/guides/providers/usage-limits/).** Usage meters with reset times and a forecast, and token stats for 7, 30 or 90 days.
- **[Skills](/docs/guides/skills-and-mcp/).** Find, create and install skills for all agents in one place.
- **[Eleven themes](/docs/guides/tools/editor/#themes).** Editors, diffs and terminals follow the theme you choose.
