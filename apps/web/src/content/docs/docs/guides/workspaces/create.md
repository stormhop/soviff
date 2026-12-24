---
title: "Create a workspace"
description: "Start from a name, an existing branch or a link to an issue."
---

Press `⇧⌘N`, or click **+** next to a Git project and choose **New worktree…**. You do not need one to start working: `⌘N` opens a chat in the current folder.

![New worktree dialog](../../../../../assets/screenshots/new-workspace.png)

| Source | Use it to |
| --- | --- |
| **Auto** | Type a name or paste an issue, pull request or merge request URL |
| **Branch** | Check out a branch that already exists |
| **Name** | Set the name exactly as you type it |

If you leave the name empty, Soviff picks one, such as `nautilus`. The line under the field shows the branch and the full path before anything is created.

## Options

- **Start from** sets the base branch. Soviff fetches the latest version of it only if **Refresh local base** is on.
- **Parent workspace** groups related work. Children appear under their parent.
- **Agent** and the message start a chat as soon as the workspace is ready.
- **Advanced** has a custom branch name and [sparse checkout](https://git-scm.com/docs/git-sparse-checkout) presets.
- **Create more** keeps the dialog open for the next workspace.

## Where worktrees are kept

By default, in `~/Library/Application Support/Soviff/worktrees/`, in a folder named after the project. Change it for all projects in **Settings → Workspaces** or for one in its settings. **Settings → Git** has an optional branch prefix.
