---
title: "Your first workspace"
description: "Add a project, give an agent a task in its own Git worktree and review the result."
---

In ten minutes you will add a repository, create a separate worktree for a task and watch an agent work in it. Your main checkout stays untouched.

You need [Soviff](/docs/getting-started/installation/macos/) and [one agent you are signed in to](/docs/getting-started/installation/agents/).

## 1. Add a project

Click **+** next to **Projects** and choose one of these:

- **Browse folder…** opens a folder. If you pick a subfolder of a repository, Soviff opens the repository root.
- **Clone from URL…** clones a repository and opens it.
- **Create new project…** makes a new folder, with Git if you want it.

A folder without Git works too, but it has no worktrees, diffs or commits. Soviff does not create a repository in it without asking.

## 2. Create a workspace

Press `⇧⌘N`. A workspace here is a [Git worktree](https://git-scm.com/docs/git-worktree): a second folder of the same repository, on its own branch.

![New workspace dialog with a name, base branch, agent and setup commands](../../../../assets/screenshots/new-workspace.png)

1. Type a name, such as `search-paging`. The line under the field shows the branch and the folder you will get.
2. Check **Start from**. This is the branch the new one grows from.
3. Pick an **Agent** and write the task in the message field. Leave **No agent** if you want an empty workspace.
4. Click **Create** or press `⌘⏎`.

If the project has a [`soviff.yaml`](/docs/reference/soviff-yaml/), the dialog lists its setup commands. Read them before you run them.

## 3. Follow the agent

The chat opens in the new workspace. You see each step the agent takes, and any question or approval appears above the message field.

![A finished chat with a changed files card next to the project files and Git changes](../../../../assets/screenshots/chat.png)

:::note
New chats start in **Full access**: the agent edits files and runs commands without asking. To be asked first, click the shield in the message field and choose **Ask for approval**. See [Approvals and permissions](/docs/guides/chat/approvals/).
:::

## 4. Review and commit

Changed files are listed under **Git** on the right. Click a file to see its diff, [edit it in place](/docs/guides/git-and-review/diffs/) if you want, then stage the files, write a message and press `⌘⏎`.

## Next steps

- [Get to know the window](/docs/getting-started/window/)
- [Run two agents in parallel](/docs/getting-started/tutorials/parallel-agents/)
- [Prepare every new worktree with a setup script](/docs/guides/workspaces/setup/)
