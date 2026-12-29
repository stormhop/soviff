---
title: "Source Control"
description: "Stage files and hunks, commit, push, pull and recover from errors."
---

The **Git** panel lists changes in groups: **Changes**, **Staged** and the commits on your branch.

![Git panel with two changed files and one staged file](../../../../../assets/screenshots/source-control.png)

## Choose what you see

The branch menu switches between all changes, uncommitted changes and a single commit. The list can be flat or a tree, with the number of added and deleted lines. **Compare to** sets the base branch and is remembered for the project or the worktree.

## Commit

Stage a file, a folder or [a single hunk](/docs/guides/git-and-review/diffs/), write a message and press `⌘⏎`. **Generate with AI** writes the message from the staged changes. Give it your own instructions under **Commit message recipe** in **Settings → Git**.

Save a message as a template for the project, the space or everywhere, then pick it from the bookmark button or type `/` in the message field. `{{branch-tail}}` inserts the part of the branch name after the last slash: on `18.0.x/APP-123`, `feat: [{{branch-tail}}] ` becomes `feat: [APP-123] `. If you save a message that already has this value in square brackets, Soviff replaces it with the variable.

The menu next to the button has **Commit & Push**, **Commit & Sync** and **Amend**.

**Discard** asks for confirmation, and the notification afterwards has **Undo**. New files go to the Trash.

## Sync with the remote

Fetch, pull, push and rebase are in the panel and its menu. If a branch has no upstream but the remote has one with the same name, Soviff offers to link them.

| Git says | Soviff offers |
| --- | --- |
| The push was rejected | **Pull**, **Sync**, **Fetch** or **Force push with lease** |
| No name or email is set | A form to set them |
| A hook failed | The full output of the hook |
| There are conflicts | The list of files, then continue, skip or abort |

If a push fails after a commit, the message says so and shows the commit hash. Your commit is safe.

## Resolve conflicts

Select a file under **Conflicts** or click **Resolve** to open the first file. In a text conflict, use the arrows to move between blocks. **Accept current** keeps the upper version, **Accept incoming** keeps the lower one and **Accept both** puts them in that order. You can also edit the result directly.

When the markers are gone, **Mark as resolved** saves and stages the file. For a deletion conflict, choose **Keep file** or **Keep deletion** in the Git panel. Click **Continue** after resolving all files.
