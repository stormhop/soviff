# Changelog

## [Unreleased]

### Changed

- Interface and chat text is 1 px smaller. Code and terminal font sizes stay under your control in Settings.

### Fixed

- Next message suggestions from Codex and Claude Code appear in the message field as soon as they are ready. Press Tab to accept one.
- The answer field in an agent question grows with your text on macOS versions where it stayed one line high.
- Worker reports, tasks and questions in Teams show formatted Markdown. A long reviewer report scrolls in the issue card instead of being cut to two lines.
- Review task names in Teams follow the interface language, and worker details show the provider name and start with the report.
- Run statistics, worker details, review results and branch changes in Teams have a close button and a single scrollbar that no longer covers text. Run statistics opens at its final size.
- The Git panel uses all available width for the branch name and shows the full name on hover.
- The Teams panel lines up with the message field in a split chat.

## [0.1.0] - 2026-12-24

The first public beta of Soviff. Features may change before 1.0.

### Agents and chat

- Codex, Claude Code and Antigravity share one chat, with approvals, plans, agent questions and a message queue. They use the CLI sign-ins you already have, or Soviff installs its own copy.
- Four permission modes, and agent rules that block chosen commands and file changes in every mode.
- Undo turn restores the files a Codex or Claude Code turn changed and returns your message to the message field.
- Rewind a chat, fork an answer into a split pane or hand the work to another agent.
- Subagents and background commands open from the chat with live output and can be stopped.
- Attach files, diffs, images and videos. Add notes to a spot or area of an image or video frame.
- A Skills page to find, edit, create and install skills for all three agents.

### Workspaces

- Each workspace is a checkout or a Git worktree with its own chats, terminals and tabs.
- Setup and archive scripts from `soviff.yaml`, plus sleep, archive, restore and automatic cleanup.
- Merge and finish merges a worktree branch, then offers to archive or delete the workspace.
- Spaces split projects into areas such as work and study, each with its own agent, permissions and accounts.
- Project groups inside a space. Drag projects in and out, rename or ungroup from the menu, and undo.
- A workspace board with status columns.

### Git and reviews

- Edit a diff in place, leave line notes for the agent, and stage files or single hunks.
- Commit, push, pull, fetch and rebase. Discarded changes can be undone.
- Git Graph with filters, checkout, cherry-pick and revert.
- GitHub pull requests and GitLab merge requests with discussions, checks and diffs.
- Jira boards linked to workspaces. Agents can read issues with `soviff jira`.

### Teams

- A coordinator splits a task between agents and collects their reports, with an optional reviewer.
- Workers can share one workspace, edit in separate worktrees or do read-only research in parallel.
- Run statistics show queue time, concurrency and token counts.

### Editor, terminal and app

- Monaco editor with autosave, and views for Markdown, CSV, PDF, Mermaid and images.
- Terminals keep running after you close the window.
- Provider limits with reset times and a forecast in the status bar, and token statistics in Settings.
- Eleven themes, English and Russian interfaces, and rebindable shortcuts.
- Beta in the status bar shows the version and links to the bug form and the releases.
- Diagnostics export removes home folder paths and access tokens.

### Platforms

- macOS 15 or later, on Apple silicon and Intel.
- Windows 11 on x64 and ARM64, as an early preview. The installer is not signed, so SmartScreen warns about it. Testing on real devices is not finished.
