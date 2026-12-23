---
title: "From a task to a commit"
description: "Ask an agent for a change, correct it in the diff, send notes back and commit."
---

Agents rarely get everything right the first time. In this tutorial you review a change the way you would review a colleague's, without leaving the window.

## 1. Ask for a small change

Open a chat in a workspace and describe one change with a clear result. Mention files with `@` so the agent does not have to look for them:

> In @src/search.ts, make search ignore letter case. Add a test and run it.

While the agent works, a line above the message field shows what it is doing. When it finishes, the turn ends with a card that lists the changed files.

## 2. Read the diff

Click a file in the card or under **Git** on the right.

![A diff with one removed line and two added lines](../../../../../assets/screenshots/diff.png)

If you see a small mistake, fix it right there. The changed side of the diff is an editor, and `⌘S` saves the file.

## 3. Send notes back

For anything larger, leave a note:

1. Hover a line in the diff and click **+**. Drag to cover several lines.
2. Write what should change and press `Enter`.
3. Add more notes in other files if you need to.
4. Send the notes to the agent. They arrive as one attachment with file names and line numbers.

## 4. Commit

1. Under **Git**, click **+** next to the files that belong to the commit. You can also stage single hunks from the diff.
2. Write a message, or click the sparkle button to have one written for you.
3. Press `⌘⏎`.

To push at the same time, open the menu next to **Commit** and choose **Commit & Push**.

## If the change went wrong

Click **Undo turn** on the changed files card. The files go back to how they were before the turn, and your message returns to the message field so you can rephrase it. This works with Codex and Claude Code. See [Undo, rewind, fork and hand off](/docs/guides/chat/history/).

## Next steps

- [Review notes for the agent](/docs/guides/git-and-review/review-notes/)
- [Block commands you never want an agent to run](/docs/guides/chat/agent-rules/)
