---
title: "Write a message"
description: "Mention files, attach anything up to 50 MB, use skills and commands, and dictate."
---

Type in the field at the bottom of the chat and press `Enter`. `Shift+Enter` adds a line. If you prefer `⌘⏎` to send, turn on **Send with Command or Ctrl + Enter** in **Settings → Chat**.

## Add context

| Type or click | To add |
| --- | --- |
| `@` | A file from the project |
| `/` | A command or a [skill](/docs/guides/skills-and-mcp/) |
| **+** | A file, up to 50 MB per message |
| Select text in the chat, then **Add to chat** | A quote from an earlier answer |
| **+** on a diff line | A [review note](/docs/guides/git-and-review/review-notes/) |

You can also paste a screenshot or drop files on the chat.

## Commands

Type `/` to see what the current agent supports. The most useful ones:

| Command | What it does |
| --- | --- |
| `/plan` | Plan first and wait for your approval |
| `/compact` | Shorten the conversation to free context |
| `/goal` | Keep working until the goal you describe is met |
| `/clear` | Open a new conversation |
| `/fork` | Continue from the last turn in a separate chat |
| `/btw` | Ask a side question without disturbing the main chat |
| `/init` | Create an instructions file for the project |
| `/handoff` | Continue with another agent |
| `/diff` | Show the changes in the workspace |
| `/copy` | Copy the latest answer |
| `/rename` | Rename the chat, for example `/rename Release checks` |
| `/usage` | Open token usage |

## Set a goal

Type `/goal` and describe the result, for example `/goal all tests pass and the changelog is updated`. Codex, Claude and Antigravity keep working on it without waiting for your next message.

The goal stays above the message field. Pause it to stop the agent, then resume, edit or clear it. `/goal pause`, `/goal resume` and `/goal clear` do the same. A new goal typed during a turn starts after that turn.

## Choose a model and effort

The model button next to the send button opens one list for the current agent, with search. The current and default models are marked. Below the list, choose the reasoning effort and, where the model supports it, a faster speed mode.

## Watch the context

The ring next to the model shows how full the context window is. Hover it to see the token count and choose **Compact context** when a long chat gets close to the limit.

## Dictate

Click the microphone and speak in Russian, English or Ukrainian. The speech model is part of Soviff, so there is nothing to download. Recognition works offline and audio never leaves your computer.

- The text appears as you speak. Press **Enter** or click the button again to finish, or **Esc** to discard it.
- Press **⌘E** (**Ctrl+E** on Windows) to start and stop from the keyboard. Hold the keys to talk and release them to finish.
- In **Settings → Chat → Voice input**, choose the speech language and microphone. Add names and terms you use often, one per line. To write a term differently, add the result after an equals sign: `ребейз = rebase`.

## Next message suggestions

After a turn, Codex and Claude Code can suggest your next message in the empty field. Press `Tab` or `→` to accept it. Each suggestion is an extra request to the agent. To turn them off, use **Next message suggestions** in **Settings → Chat**.
