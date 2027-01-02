---
title: Changelog
description: Tovvu release notes, including earlier Soviff releases.
---

## 0.1.6

[Download Soviff 0.1.6](https://github.com/stormhop/tovvu/releases/tag/v0.1.6). The full list is in [`CHANGELOG.md`](https://github.com/stormhop/tovvu/blob/main/CHANGELOG.md).

### New

- **Soviff Remote.** Continue your chats from a phone. Turn it on in Settings → Remote access and scan the QR code once. This is an experimental feature and it is off by default.
- **Access levels.** Choose view only, work with agents or full access with files, Git and terminals. You can revoke a phone at any time.
- **Phone app.** Add it to the Home Screen to get notifications when an agent needs you, attach photos and dictate messages.

### Changed

- **Settings.** Updates have their own section, and Workspaces is now called Worktrees.

### Fixed

- Settings open faster the first time.
- What's new opens with its text right away.

## 0.1.5

[Download Soviff 0.1.5](https://github.com/stormhop/tovvu/releases/tag/v0.1.5). The full list is in [`CHANGELOG.md`](https://github.com/stormhop/tovvu/blob/main/CHANGELOG.md).

### New

- **Tasks across repositories.** Start from the home screen or a Jira issue. Choose a base branch for each repository, work in one chat and commit and push from the task overview.
- **Offline voice input.** Dictate messages in Russian, English or Ukrainian on your device.
- **GitHub and GitLab.** Create issues from templates, review individual commits and follow live GitLab job logs.
- **Jira subtasks.** Expand an issue to see its subtasks in the list.

### Fixed

- Scrolling over a suggested change, a code block or pipeline stages now moves the page.

## 0.1.4

[Download Soviff 0.1.4](https://github.com/stormhop/tovvu/releases/tag/v0.1.4). The full list is in [`CHANGELOG.md`](https://github.com/stormhop/tovvu/blob/main/CHANGELOG.md).

### New

- **Chats without a project.** Start one right away, find it from any space and continue it in a project with its messages and selected files.
- **Conflicts in the diff.** Choose the current change, the incoming change or both for each block, edit the result and mark the file as resolved.
- **Full reviews of GitHub pull requests and GitLab merge requests.** Comment on a line, request changes, switch between draft and ready, and merge without leaving Soviff.
- **Desktop notifications** for new Jira, GitLab and GitHub events. A blue dot on the menu bar icon shows that the inbox has unread events.
- **Commit templates** are saved for a space and work in all of its projects.
- **Ghostty themes** can be imported for the terminal, with font and cursor settings if you want them.

### Changed

- The inbox filters events by source, loads 20 at a time and expands to show related activity.
- GitHub and GitLab issues open as a page with reactions. Back returns to the same place in the list.
- GitLab and GitHub sections are in English in every app language.
- Stats & Usage has a daily chart, a 24-hour view and one table by model, project, chat or day.
- Every theme has its own status colors, so added and removed lines are easier to tell apart.

### Fixed

- File diffs scroll more smoothly on macOS, and lists no longer jump past their first or last row.
- Terminal tabs accept input while the shell starts.
- Usage costs include current models, Codex Fast mode, long context and subagents, for past chats as well.
- The suggested next message stays after you reopen a chat or reload the window.
- Large diffs keep syntax highlighting while you scroll.
- **Your edits are safer.** Delete keeps workspaces with uncommitted changes, removing a project asks about unsaved files, and autosave does not overwrite changes made by other programs.
- A queued message sent with Steer reaches the agent only once.
- Quick changes in the settings of a space no longer overwrite each other.
- The inbox shows every new event, not only the first 50.
- Closed terminals do not keep running in the background.

## 0.1.3

[Download Soviff 0.1.3](https://github.com/stormhop/tovvu/releases/tag/v0.1.3). The full list is in [`CHANGELOG.md`](https://github.com/stormhop/tovvu/blob/main/CHANGELOG.md).

### New

- **Spaces** separate work, clients and personal projects. Each has its own projects and its own Jira, GitLab and GitHub accounts, and you switch between them at the top of the sidebar.
- **Agents in other spaces stay in sight.** A space appears beside the current one when an agent works there, needs you, failed or has a new result. Point at it to see its chats.
- **GitHub pull requests and GitLab merge requests** share one screen with filters, threads, approvals, pipelines and job logs. GitLab also shows reactions and why a merge is blocked.
- **A chat beside an issue or review.** Open Jira, GitLab or GitHub from the sidebar and work with an agent next to it.
- **Goals.** Type `/goal`, and the agent keeps working until the goal is met. New commands: `/diff`, `/usage`, `/copy` and `/rename`.
- **MCP servers** from Codex, Claude Code, Cursor, VS Code and other apps are found in Settings and can be added for every agent.
- **Activity inbox** shows comments, review requests, failed checks and Jira status changes.

### Changed

- Settings → Integrations is replaced by the pages of spaces. Accounts are turned on where they are used. Check them after the update.
- The All projects view is gone. Search and Activity inbox still cover every space.
- Agents need permission to change Jira, GitLab and GitHub in each space.

### Fixed

- Chats open from History right away, and long chats no longer jump when you scroll up.
- Opening a diff no longer stalls the window when several long chats are open.
- The first click after a break is less likely to freeze when the Mac is low on memory.
- A team review continues when files change while it runs.
- Antigravity accepts pasted images.
- Self-hosted GitLab shows user photos kept in separate storage.

## 0.1.2

[Download Soviff 0.1.2](https://github.com/stormhop/tovvu/releases/tag/v0.1.2). The full list is in [`CHANGELOG.md`](https://github.com/stormhop/tovvu/blob/main/CHANGELOG.md).

### Fixed

- **Smooth scrolling is back** in files and diffs on macOS. It could drop to about six frames per second, most of all with several chats open.
- Words, table rows and code that are already on screen no longer flicker while an answer is being written.
- Release notes of an available update are shown in your language, and the update notice opens them directly.
- After an update, Soviff opens your workspace instead of Settings.

## 0.1.1

[Download Soviff 0.1.1](https://github.com/stormhop/tovvu/releases/tag/v0.1.1). The full list is in [`CHANGELOG.md`](https://github.com/stormhop/tovvu/blob/main/CHANGELOG.md).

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

The first public beta. [Download Soviff 0.1.0](https://github.com/stormhop/tovvu/releases/tag/v0.1.0) for macOS or Windows. Full detailed commit history lives in `CHANGELOG.md` in the [GitHub repository](https://github.com/stormhop/tovvu/blob/main/CHANGELOG.md).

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
