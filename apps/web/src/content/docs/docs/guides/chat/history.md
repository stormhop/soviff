---
title: "Undo, rewind, fork and hand off"
description: "Take back a turn, try another direction or continue with a different agent."
---

| Action | Files | Conversation |
| --- | --- | --- |
| **Undo turn** | Restored to how they were before the turn | The turn and everything after it are removed |
| **Rewind** | Not changed | Returns to an earlier message |
| **Fork** | Not changed | Copied into a new chat beside this one |
| **Hand off** | Not changed | Continued in a new chat with another agent |

## Undo a turn

Click **Undo turn** on the changed files card. Your message returns to the message field.

This works with Codex and Claude Code in Git projects, because Soviff saves a snapshot of the files before and after each turn. To turn snapshots off, use **Undo agent turns** in **Settings → Chat**.

## Rewind and fork

Use the actions under a message. Rewind when the agent misunderstood you and you want to rephrase. Fork when the answer is good and you want to try two ways forward.

## Hand off to another agent

Choose **Hand off to agent** in the chat menu or type `/handoff`. Pick the agent, its model and effort, and what to pass on:

- **Latest status (recommended)** gives a recent excerpt and the path to the full record.
- **Full transcript** asks the new agent to read everything.

The new agent is told to check the workspace before it continues.

## Search a long chat

`⌘F` searches the whole conversation, including pages that are not loaded yet. The marks on the right edge jump between your messages.
