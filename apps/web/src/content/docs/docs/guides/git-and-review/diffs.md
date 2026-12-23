---
title: "Edit inside a diff"
description: "Compare changes inline or side by side, fix code on the spot and stage single hunks."
---

Click a changed file to open its diff.

![Inline diff of src/server.ts](../../../../../assets/screenshots/diff.png)

- **Edit** the changed side and save with `⌘S`.
- **Switch** between inline and side-by-side view with the button above the diff.
- **Stage, unstage or discard** a single hunk with the buttons next to it.
- **Hide unchanged code, wrap lines or show whitespace** from the menu.

A diff follows its file. When you stage or commit it, the tab shows the staged or committed version. A tab with unsaved edits stays where it is.

## Review everything at once

Press `⇧⌘D` to open all changes in one tab. The file name stays at the top while you scroll, and the tree on the right jumps between files.

## If the file changes on disk

An agent may edit the file you have open. Soviff then asks what to do: **Reload**, **Keep mine** or, in the editor, **Compare**.
