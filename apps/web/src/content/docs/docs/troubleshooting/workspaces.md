---
title: "Workspaces and setup"
description: "Fix setup scripts that do not run, missing files and worktrees that cannot be removed."
---

## The setup script does not run

1. Check the format. The script must be a string under `scripts.setup`. A `setup` key at the top level or a YAML list is ignored.
2. Look for a request to approve the commands. They wait for you after every change.
3. Check **When to run setup** and **Command source** in the project settings.

## The setup script fails, but works in my terminal

The script runs in the new worktree, not in the main checkout. Use `SOVIFF_ROOT_PATH` to reach files there. Open the log from the message, fix the script and choose **Retry**.

## `.env` is missing in a new worktree

Add its exact path to `.worktreeinclude`. The file must be ignored by Git, and patterns such as `.env*` do not work.

## My uncommitted changes are not in the new worktree

A worktree starts from a commit. Commit your changes first, or create a branch with them and start from it.

## A workspace cannot be deleted

The dialog shows what blocks it, usually uncommitted files or unpushed commits. Commit, push or choose force deletion if you no longer need them.

## The project folder is missing

Its chats are still readable. Choose **Locate folder** if you moved it, or put the folder back.
