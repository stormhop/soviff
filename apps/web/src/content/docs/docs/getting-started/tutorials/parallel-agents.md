---
title: "Run two agents in parallel"
description: "Give two agents separate worktrees so neither waits for the other or overwrites its files."
---

Two agents in one folder edit the same files and break each other's tests. Worktrees solve that: each agent gets its own folder and branch.

## 1. Prepare the project once

A new worktree has only the files in Git. Dependencies and local settings are missing, so tell Soviff how to add them. Create `soviff.yaml` in the repository root:

```yaml
scripts:
  setup: npm ci
```

List ignored files that every worktree needs in `.worktreeinclude`, one path per line:

```text
.env.local
```

Commit both files. See [Setup scripts and shared files](/docs/guides/workspaces/setup/).

## 2. Create two workspaces

1. Press `⇧⌘N`, name the first one `search-paging`, pick an agent and write its task.
2. Turn on **Create more** before you click **Create**. The dialog stays open.
3. Name the second one `upload-retry`, pick another agent if you like, and write its task.

Soviff asks you to approve the setup commands the first time it meets them.

## 3. Work while they run

Both workspaces appear under the project, with the state of each chat. Keep working in your main checkout or open **Activity** to see who needs you.

![Activity inbox with questions, approvals and finished turns](../../../../../assets/screenshots/activity.png)

If you leave the computer, turn on notifications in **Settings → Notifications** and set **Keep computer awake** to **While agents work**.

## 4. Bring the work together

Review and commit in each workspace. Then right-click a workspace and choose **Merge and finish…**. Pick the target branch, check the number of commits and merge. Soviff then offers to archive or delete the worktree.

Merge the smaller change first. If the second one conflicts, rebase it on the updated branch from the Git panel and resolve the conflicts there.

## Next steps

- [Let a coordinator split the work](/docs/getting-started/tutorials/first-team/)
- [Clean up finished worktrees](/docs/guides/workspaces/lifecycle/)
