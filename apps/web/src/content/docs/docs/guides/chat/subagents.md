---
title: "Subagents and background commands"
description: "See what subagents do, answer for them and stop commands that keep running."
---

Codex and Claude Code can start subagents and leave commands running in the background. Both appear in the chat as rows you can open.

![Two subagents, one of which waits for permission to run tests](../../../../../assets/screenshots/chat-subagents.png)

## Subagents

Open a row to see the prompt, the steps as they happen, token use and the result. A subagent that waits for permission is marked **Needs you**, and the request names it. You can stop one subagent without stopping the chat. After five minutes of silence the row shows how long there has been no activity.

## Background commands

Dev servers and watchers keep running after the turn ends, with live output. Stop them from the same list above the message field.

## See also

- [Resources and ports](/docs/guides/tools/resources/)
- [Teams and orchestration](/docs/guides/orchestration/), where workers are full chats you can talk to
