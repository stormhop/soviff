---
title: Diffs, Git Graph & PR review
description: Edit working files inside diffs, attach line notes to agents, stage hunks and review PRs, MRs and Jira boards.
---

Review is built directly into the agent loop so you never have to jump to another Git client or browser tab.

## Editable inline diffs & View all

Every agent turn lands as a diff card in the chat timeline. Click any file to inspect it in Monaco, or open **View all** to review an entire change group in one virtualized tab:

- Edit the working file directly inside the diff and save with `⌘S`.
- Add line notes on any hunk and send them back to the agent as a single structured attachment.
- Switch the right-hand Source Control panel between a flat list and a compact folder tree with file counts and `+ / -` totals.

## Source Control & Git Graph

- Stage, unstage or discard individual hunks, files or folders.
- Commit with `⌘⏎`, push, pull, fetch and rebase with guided conflict recovery and full Git hook output.
- Open **Git Graph** as a tab to filter by branch or message, search commit hashes, inspect diffs, branch, checkout, cherry-pick or revert.

## GitHub, GitLab & Jira

Connect accounts via macOS Keychain tokens or your local `gh` / `glab` CLIs:

- **PRs & MRs** — Filter across repositories by assignment, requested review or authorship. Read discussions, reply, resolve threads, inspect CI checks and jump directly between comments and diff lines.
- **Issues & Jira** — Filter sprints and assignees, drag cards through workflow transitions, edit issue fields inline and open or create a linked workspace directly from any ticket.
