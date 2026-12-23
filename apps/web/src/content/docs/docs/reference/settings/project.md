---
title: "Project settings"
description: "Branches, worktrees, scripts and instruction files of one project."
---

Open the project menu and choose **Project settings**. A value here overrides the one for the app.

| Section | What is there |
| --- | --- |
| **General** | Name, icon and color, default base branch and folder trust |
| **Worktrees** | Location, branch prefix and shared paths |
| **Setup and archive** | Scripts, when they run and sparse checkout presets |
| **Project files** | Instruction files for agents, MCP configurations and `soviff.yaml` |

A folder without Git has only **General** and **Project files**.

## Command source

If scripts are set both here and in `soviff.yaml`, this decides which run:

| Value | Runs |
| --- | --- |
| **Automatic** | Your script if there is one, otherwise the one from the repository |
| **Local only** | Yours |
| **Shared only** | The one from the repository |
| **Run both** | The repository's, then yours |

## When to run setup

**Run by default**, **Ask every time** or **Skip by default**. You can change the choice for each new workspace.
